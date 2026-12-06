import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import Subscription from '../models/Subscription.js';
import Coupon from '../models/Coupon.js';
import Workspace from '../models/Workspace.js';
import BillingWebhook from '../models/BillingWebhook.js';
import { getIO } from '../socket.js';
import { addMonths, assertPlan, BillingError, normalizeCouponCode, priceCents, quotePlan } from './billingPricing.js';
import { assertPaymentsAvailable, checkoutPayerEmail, createMercadoPagoClient, paymentConfiguration, validateCheckoutUrl, verifyPaymentEnvironment } from './mercadoPago.js';
import { purgeWorkspace, workspaceVisible } from './workspaceLifecycle.js';

const asDate = value => { const date = new Date(value); return Number.isFinite(date.getTime()) ? date : null; };
const amountCents = value => Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : NaN;
const notifyWorkspace = id => {
  getIO()?.to(`workspace:${id}`).emit('workspace:changed');
  getIO()?.in(`workspace:${id}`).disconnectSockets(true);
};
const snapshotCoupon = coupon => coupon ? { _id: coupon._id, code: coupon.code, kind: coupon.kind, value: coupon.value, durationMonths: coupon.durationMonths } : undefined;
export function serializeCoupon(coupon) {
  return { _id: coupon._id, code: coupon.code, kind: coupon.kind, value: coupon.value, maxUses: coupon.maxUses,
    durationMonths: coupon.durationMonths, validFrom: coupon.validFrom, validUntil: coupon.validUntil,
    active: coupon.active, usedCount: coupon.usedBy?.length || 0, reservedCount: coupon.reservations?.length || 0, createdAt: coupon.createdAt };
}
export async function serializeSubscription(subscription) {
  const workspace = await Workspace.findById(subscription.workspaceId).select('name status accessType paidUntil trialUntil ownerId deleting billingSubscriptionId').lean();
  const confirmed = subscription.payments.some(payment => payment.status === 'approved');
  const cancellationPending = subscription.desiredStatus === 'canceled' && subscription.status !== 'cancelled';
  const paymentState = confirmed ? 'confirmed' : subscription.paidCycles ? 'refunded' : subscription.status === 'cancelled' ? 'cancelled' :
    subscription.creationRejectedAt ? 'failed' : subscription.status === 'review' ? 'review' : 'pending';
  const canContinuePayment = subscription.status === 'pending' && !subscription.paidCycles &&
    !subscription.removalRequestedAt && subscription.desiredStatus !== 'canceled' &&
    (!subscription.lastError || Boolean(subscription.creationRejectedAt));
  return { _id: subscription._id, workspace: workspaceVisible(workspace) ? workspace : null,
    workspaceName: subscription.workspaceName, renewalOf: subscription.renewalOf,
    current: String(workspace?.billingSubscriptionId) === String(subscription._id),
    purchasePending: !subscription.paidCycles && !subscription.removedAt,
    paymentState,
    removalPending: Boolean(subscription.removalRequestedAt && !subscription.removedAt),
    workspaceDeleted: subscription.removalKind === 'workspace' && !workspace,
    creationErrorCode: subscription.creationErrorCode,
    canContinuePayment,
    plan: subscription.plan, currency: subscription.currency,
    status: subscription.status, paidCycles: subscription.paidCycles, paidUntil: subscription.paidUntil,
    nextAmount: subscription.nextAmountCents / 100, nextPaymentAt: subscription.nextPaymentAt,
    checkoutUrl: canContinuePayment ? subscription.checkoutUrl : undefined,
    autoResumeAt: subscription.resumeAt, cancellationPending,
    needsReview: subscription.status === 'review',
    renewalNeedsAttention: confirmed && Boolean(subscription.lastError) && !cancellationPending,
    createdAt: subscription.createdAt };
}
const leaseLost = () => new BillingError('La operación fue reemplazada por otra actualización. Vuelve a consultar la suscripción.', 409, 'BILLING_LEASE_LOST');
async function persistSubscription(subscription) {
  const lease = subscription.$locals.billingLease;
  if (!lease) throw leaseLost();
  await lease.guard();
  const plain = subscription.toObject({ depopulate: true });
  const set = {}, unset = {};
  for (const name of Object.keys(subscription.schema.paths)) {
    if (name.includes('.') || ['_id', '__v', 'lockToken', 'lockUntil'].includes(name)) continue;
    if (plain[name] === undefined) unset[name] = 1;
    else set[name] = plain[name];
  }
  const updated = await Subscription.findOneAndUpdate({ _id: subscription._id, lockToken: lease.token,
    lockUntil: { $gt: lease.now() }, __v: subscription.__v },
    { $set: set, $unset: unset, $inc: { __v: 1 } }, { new: true, runValidators: true });
  if (!updated) throw leaseLost();
  subscription.set(updated.toObject());
  return subscription;
}
async function mutateProvider(subscription, task) {
  await subscription.$locals.billingLease.guard();
  return task();
}
export function createBillingService({ client = createMercadoPagoClient(), now = () => new Date(), leaseMs = 180000 } = {}) {
  async function getCoupon(code) {
    const normalized = normalizeCouponCode(code);
    if (!normalized) return null;
    const coupon = await Coupon.findOne({ code: normalized, active: true, deletedAt: null });
    const date = now();
    if (!coupon || (coupon.validFrom && coupon.validFrom > date) || (coupon.validUntil && coupon.validUntil <= date) ||
        coupon.usedBy.length + coupon.reservations.length >= coupon.maxUses) {
      throw new BillingError('El cupón no está disponible, ha vencido o alcanzó sus usos.', 400, 'COUPON_UNAVAILABLE');
    }
    return coupon;
  }
  async function reserveCoupon(subscription) {
    await subscription.$locals.billingLease.guard();
    if (!subscription.coupon?._id) return;
    const date = now();
    const coupon = await Coupon.findOneAndUpdate({
      _id: subscription.coupon._id, active: true, deletedAt: null,
      $and: [{ $or: [{ validFrom: null }, { validFrom: { $lte: date } }] },
        { $or: [{ validUntil: null }, { validUntil: { $gt: date } }] }],
      $expr: { $lt: [{ $add: [{ $size: '$usedBy' }, { $size: '$reservations' }] }, '$maxUses'] },
      reservations: { $ne: subscription._id }, usedBy: { $ne: subscription._id }
    }, { $addToSet: { reservations: subscription._id } }, { new: true });
    if (!coupon) {
      const existing = await Coupon.exists({ _id: subscription.coupon._id, $or: [{ reservations: subscription._id }, { usedBy: subscription._id }] });
      if (!existing) throw new BillingError('El cupón acaba de alcanzar sus usos o ya no está activo.', 409, 'COUPON_UNAVAILABLE');
    }
  }
  async function releaseCoupon(subscription) {
    await subscription.$locals.billingLease.guard();
    if (subscription.coupon?._id) await Coupon.updateOne({ _id: subscription.coupon._id }, { $pull: { reservations: subscription._id } });
  }
  async function consumeCoupon(subscription) {
    await subscription.$locals.billingLease.guard();
    if (!subscription.coupon?._id) return;
    // A late provider payment after checkout cancellation must not overrun a coupon's hard limit.
    const consumed = await Coupon.updateOne({ _id: subscription.coupon._id,
      $or: [{ usedBy: subscription._id }, { reservations: subscription._id },
        { $expr: { $lt: [{ $add: [{ $size: '$usedBy' }, { $size: '$reservations' }] }, '$maxUses'] } }]
    }, { $pull: { reservations: subscription._id }, $addToSet: { usedBy: subscription._id } });
    if (!consumed.matchedCount) throw new BillingError('Un pago tardío requiere revisar el cupón y su reembolso.', 409, 'COUPON_PAYMENT_REVIEW');
  }
  async function withLock(id, task) {
    const token = randomUUID();
    const subscription = await Subscription.findOneAndUpdate({ _id: id,
      $or: [{ lockUntil: null }, { lockUntil: { $lte: now() } }]
    }, { $set: { lockToken: token, lockUntil: new Date(now().getTime() + leaseMs) } }, { new: true });
    if (!subscription) throw new BillingError('Esta suscripción se está actualizando. Inténtalo en unos segundos.', 409, 'BILLING_BUSY');
    let lost = false, renewing = null;
    const renew = async () => {
      if (lost) throw leaseLost();
      if (!renewing) renewing = (async () => {
        const renewed = await Subscription.updateOne({ _id: id, lockToken: token, lockUntil: { $gt: now() } },
          { $set: { lockUntil: new Date(now().getTime() + leaseMs) } });
        if (!renewed.matchedCount) { lost = true; throw leaseLost(); }
      })().finally(() => { renewing = null; });
      return renewing;
    };
    const guard = async () => {
      await renew();
      if (!await Subscription.exists({ _id: id, lockToken: token, __v: subscription.__v })) { lost = true; throw leaseLost(); }
    };
    subscription.$locals.billingLease = { token, now, guard };
    const heartbeat = setInterval(() => { void renew().catch(() => { lost = true; }); }, Math.min(10000, Math.floor(leaseMs / 3)));
    heartbeat.unref();
    try { return await task(subscription); }
    finally {
      clearInterval(heartbeat);
      if (renewing) await renewing.catch(() => {});
      await Subscription.updateOne({ _id: id, lockToken: token }, { $unset: { lockUntil: 1, lockToken: 1 } });
    }
  }
  function assertRemote(subscription, remote) {
    if (!remote?.id || String(remote.external_reference) !== String(subscription._id) ||
        (subscription.providerId && remote.id !== subscription.providerId) || remote.auto_recurring?.currency_id !== 'MXN' ||
        Number(remote.auto_recurring?.frequency) !== (subscription.plan === 'annual' ? 12 : 1) ||
        remote.auto_recurring?.frequency_type !== 'months' ||
        (subscription.providerCollectorId && String(remote.collector_id) !== subscription.providerCollectorId)) {
      throw new BillingError('La suscripción del proveedor requiere revisión.', 502, 'PROVIDER_MISMATCH');
    }
  }
  async function applyNextPrice(subscription, remote) {
    if (amountCents(remote.auto_recurring.transaction_amount) === subscription.nextAmountCents) return remote;
    const updated = await mutateProvider(subscription, () => client.update(subscription.providerId,
      { auto_recurring: { transaction_amount: subscription.nextAmountCents / 100, currency_id: 'MXN' } },
      `${subscription._id}-price-${subscription.paidCycles}-${subscription.nextAmountCents}`));
    assertRemote(subscription, updated);
    if (amountCents(updated.auto_recurring.transaction_amount) !== subscription.nextAmountCents) {
      throw new BillingError('El proveedor no confirmó el próximo importe.', 502, 'PRICE_NOT_APPLIED');
    }
    return updated;
  }
  async function attachRemote(subscription, remote) {
    assertRemote(subscription, remote);
    subscription.providerId = remote.id;
    subscription.providerCollectorId = String(remote.collector_id);
    if (remote.payer_id) subscription.providerPayerId = String(remote.payer_id);
    subscription.providerStatus = remote.status;
    subscription.providerAmountCents = amountCents(remote.auto_recurring.transaction_amount);
    if (remote.init_point) subscription.checkoutUrl = validateCheckoutUrl(remote.init_point);
    await persistSubscription(subscription);
  }
  async function ensureProviderSubscription(subscription) {
    if ((subscription.renewalOf || subscription.workspaceActivatedAt) &&
        !await Workspace.exists({ _id: subscription.workspaceId, deleting: false })) {
      subscription.desiredStatus = 'canceled';
      subscription.resumeAt = undefined;
      await persistSubscription(subscription);
    }
    if (subscription.providerId) return client.get(subscription.providerId);
    if (!subscription.creationAttemptedAt && (subscription.checkoutExpiresAt <= now() || subscription.desiredStatus === 'canceled')) return null;
    // Recover an accepted POST after a timeout before attempting the same idempotent creation again.
    const search = subscription.creationAttemptedAt ? await client.findByReference(String(subscription._id)) : { results: [] };
    const matches = (search.results || []).filter(item => String(item.external_reference) === String(subscription._id));
    if (matches.length > 1) throw new BillingError('Se requiere revisar la suscripción antes de continuar.', 409, 'DUPLICATE_PROVIDER_SUBSCRIPTION');
    if (matches.length === 1) {
      const remote = await client.get(matches[0].id);
      await attachRemote(subscription, remote);
      return remote;
    }
    if (subscription.creationAttemptedAt) {
      throw new BillingError('Estamos confirmando la compra con Mercado Pago. No crees otra suscripción; vuelve a consultar esta compra en unos minutos.', 409, 'CHECKOUT_CONFIRMING');
    }
    await reserveCoupon(subscription);
    subscription.creationAttemptedAt = now();
    await persistSubscription(subscription);
    let remote;
    try { remote = await mutateProvider(subscription, () => client.create({
      reason: `TABLEU · ${subscription.workspaceName} · ${subscription.plan === 'annual' ? 'anual' : 'mensual'}`,
      external_reference: String(subscription._id), payer_email: subscription.payerEmail,
      // The provider appends its own query parameters. The account page resolves
      // pending purchases from the authenticated API rather than the return URL.
      back_url: `${client.config.origin}/espacios`,
      auto_recurring: { frequency: subscription.plan === 'annual' ? 12 : 1, frequency_type: 'months',
        transaction_amount: subscription.nextAmountCents / 100, currency_id: 'MXN' }, status: 'pending'
    }, String(subscription._id))); }
    catch (error) {
      subscription.creationErrorCode = error.code || 'PROVIDER_UNKNOWN';
      if (error.creationRejected) {
        subscription.creationAttemptedAt = undefined;
        subscription.creationRejectedAt = now();
        await releaseCoupon(subscription);
      }
      await persistSubscription(subscription);
      throw error;
    }
    subscription.creationErrorCode = undefined;
    subscription.creationRejectedAt = undefined;
    await attachRemote(subscription, remote);
    return remote;
  }
  async function checkout(owner, body, renewal = null) {
    assertPaymentsAvailable(client.config);
    if (!['owner', 'superAdmin'].includes(owner.role)) throw new BillingError('Activa una cuenta Owner para adquirir espacios.', 403, 'OWNER_REQUIRED');
    assertPlan(body.plan);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 80) throw new BillingError('El espacio debe tener un nombre de 1 a 80 caracteres.');
    if (typeof body.requestId !== 'string' || !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(body.requestId)) {
      throw new BillingError('La solicitud de compra no tiene un identificador válido.');
    }
    const code = normalizeCouponCode(body.couponCode);
    let subscription = await Subscription.findOne({ ownerId: owner._id, requestId: body.requestId });
    if (!subscription) {
      if (await Subscription.countDocuments({ ownerId: owner._id, status: 'pending' }) >= 5) {
        throw new BillingError('Termina o cancela tus compras pendientes antes de crear otra.', 409, 'CHECKOUT_LIMIT');
      }
      const coupon = snapshotCoupon(await getCoupon(code));
      const subscriptionId = new mongoose.Types.ObjectId(), workspaceId = renewal?.workspace._id || new mongoose.Types.ObjectId();
      try {
        subscription = await Subscription.create({ _id: subscriptionId, workspaceId, workspaceName: name,
          ownerId: owner._id, payerEmail: checkoutPayerEmail(client.config, owner.email), requestId: body.requestId, plan: body.plan,
          environment: client.config.environment, coupon, nextAmountCents: priceCents(body.plan, 0, coupon),
          ...(renewal ? { renewalOf: renewal.previous._id, renewalKey: String(renewal.previous._id), previousPaidUntil: renewal.workspace.paidUntil } : {}),
          checkoutExpiresAt: new Date(now().getTime() + 24 * 3600000) });
      } catch (error) {
        if (error.code !== 11000) throw error;
        subscription = await Subscription.findOne({ ownerId: owner._id, requestId: body.requestId });
        if (!subscription && renewal) throw new BillingError('Ya hay una reactivación pendiente para este espacio. Revísala en Compras pendientes.', 409, 'RENEWAL_PENDING');
      }
    }
    if (!subscription || subscription.plan !== body.plan || subscription.workspaceName !== name || (subscription.coupon?.code || '') !== code ||
        (renewal && String(subscription.renewalOf) !== String(renewal.previous._id))) {
      throw new BillingError('Este identificador ya pertenece a otra compra.', 409, 'IDEMPOTENCY_CONFLICT');
    }
    if (subscription.status === 'cancelled' || subscription.removalRequestedAt) throw new BillingError('La compra ya fue cancelada. Inicia una nueva.', 409, 'CHECKOUT_CANCELLED');
    return withLock(subscription._id, async locked => {
      try {
        if (locked.renewalOf && !await Workspace.exists({ _id: locked.workspaceId, billingSubscriptionId: locked.renewalOf, deleting: false, status: 'active' })) {
          locked.desiredStatus = 'canceled';
          await persistSubscription(locked);
          throw new BillingError('El espacio ya no admite esta reactivación.', 409, 'RENEWAL_UNAVAILABLE');
        }
        // A corrected test buyer may be used only before creation or after a
        // definite rejection. Never change the identity of an uncertain charge.
        if (!locked.providerId && !locked.creationAttemptedAt) {
          locked.payerEmail = checkoutPayerEmail(client.config, owner.email);
        }
        locked.creationRejectedAt = undefined;
        const remote = await ensureProviderSubscription(locked);
        if (!remote) throw new BillingError('Este enlace de compra venció. Inicia una nueva compra.', 409, 'CHECKOUT_EXPIRED');
        // Recheck an existing mandate before sending the buyer back to checkout.
        // A completed payment must never be presented as another purchase attempt.
        if (remote.status !== 'pending') {
          await reconcileLocked(locked);
          return { subscription: await serializeSubscription(locked) };
        }
        locked.lastError = undefined;
        locked.nextReconcileAt = new Date(now().getTime() + 60000);
        await persistSubscription(locked);
        return { subscription: await serializeSubscription(locked), checkoutUrl: locked.checkoutUrl };
      } catch (error) {
        if (error.code !== 'CHECKOUT_CONFIRMING' || !locked.lastError) locked.lastError = error.code || 'CHECKOUT_ERROR';
        locked.nextReconcileAt = new Date(now().getTime() + 60000);
        await persistSubscription(locked);
        throw error;
      }
    });
  }
  async function reconcileLocked(subscription, { forcePaymentId } = {}) {
    // A rejected checkout is retried only by its owner, never by the worker.
    if (subscription.creationRejectedAt && !subscription.providerId && !subscription.removalRequestedAt && subscription.checkoutExpiresAt > now()) {
      subscription.nextReconcileAt = new Date(now().getTime() + 60000);
      await persistSubscription(subscription);
      return subscription;
    }
    let remote = await ensureProviderSubscription(subscription);
    if (!remote) {
      subscription.status = 'cancelled';
      subscription.desiredStatus = 'canceled';
      subscription.renewalKey = undefined;
      await releaseCoupon(subscription);
      subscription.nextReconcileAt = new Date(now().getTime() + 24 * 3600000);
      await persistSubscription(subscription);
      return subscription;
    }
    assertRemote(subscription, remote);
    if (subscription.environment !== client.config.environment) throw new BillingError('La cuenta de pagos no corresponde al entorno.', 503, 'PAYMENT_ENVIRONMENT');
    if (!subscription.providerId) await attachRemote(subscription, remote);
    const legacyModeReview = subscription.environment === 'sandbox' && subscription.status === 'review' &&
      subscription.lastError === 'PAYMENT_MISMATCH' && subscription.desiredStatus === 'paused' &&
      !subscription.paidCycles && !subscription.payments.length && !subscription.resumeAt &&
      !subscription.removalRequestedAt && !subscription.removedAt && !subscription.renewalOf && !subscription.workspaceActivatedAt;
    let sellerAccount, verifiedLiveModePayment = false;
    // One lookup per reconciliation; do not retain account profiles between runs.
    const loadSeller = async () => sellerAccount ||= await client.user(subscription.providerCollectorId);
    const invoices = await client.invoices(remote.id, () => subscription.$locals.billingLease.guard());
    invoices.sort((a, b) => new Date(a.debit_date || a.date_created) - new Date(b.debit_date || b.date_created) || String(a.id).localeCompare(String(b.id)));
    for (const invoice of invoices) {
      await subscription.$locals.billingLease.guard();
      if (String(invoice.preapproval_id) !== subscription.providerId || !invoice.payment?.id) continue;
      if (String(invoice.external_reference) !== String(subscription._id)) throw new BillingError('La factura no pertenece a la suscripción.', 502, 'INVOICE_MISMATCH');
      const existing = subscription.payments.find(item => item.paymentId === String(invoice.payment.id));
      const existingInvoice = subscription.payments.find(item => item.invoiceId === String(invoice.id));
      if ((existingInvoice && existingInvoice.paymentId !== String(invoice.payment.id)) || (existing && existing.invoiceId !== String(invoice.id))) {
        throw new BillingError('La relación entre factura y pago cambió y requiere revisión.', 409, 'INVOICE_PAYMENT_CHANGED');
      }
      const invoiceChanged = existing && ((asDate(invoice.last_modified)?.getTime() || 0) > (existing.providerUpdatedAt?.getTime() || 0) ||
        invoice.payment.status !== existing.status || invoice.currency_id !== 'MXN' || amountCents(invoice.transaction_amount) !== existing.amountCents);
      const recentlyVerified = existing?.verifiedAt && now().getTime() - existing.verifiedAt.getTime() < 24 * 3600000;
      if (existing && !invoiceChanged && recentlyVerified && String(forcePaymentId) !== existing.paymentId) continue;
      const payment = await client.payment(invoice.payment.id);
      if (String(payment.id) !== String(invoice.payment.id) || payment.currency_id !== 'MXN' ||
          String(payment.collector_id) !== subscription.providerCollectorId ||
          (subscription.providerPayerId && String(payment.payer?.id) !== subscription.providerPayerId) ||
          (remote.payer_id && String(payment.payer?.id) !== String(remote.payer_id)) ||
          (payment.external_reference != null && String(payment.external_reference) !== String(subscription._id))) {
        throw new BillingError('El pago no corresponde a esta suscripción o entorno.', 502, 'PAYMENT_MISMATCH');
      }
      const paymentEnvironment = await verifyPaymentEnvironment(subscription.environment, payment, loadSeller);
      const effectivePaymentStatus = payment.status === 'approved' && Number(payment.transaction_amount_refunded || 0) >= Number(payment.transaction_amount) ? 'refunded' : payment.status;
      const updatedAt = asDate(payment.date_last_updated) || now();
      if (existing && existing.providerUpdatedAt > updatedAt) continue;
      if (existing) {
        if (amountCents(payment.transaction_amount) !== existing.amountCents || amountCents(invoice.transaction_amount) !== existing.amountCents || invoice.currency_id !== 'MXN') {
          throw new BillingError('El importe histórico del pago requiere revisión.', 409, 'PAYMENT_AMOUNT_MISMATCH');
        }
        existing.status = effectivePaymentStatus;
        existing.providerUpdatedAt = updatedAt;
        existing.verifiedAt = now();
        continue;
      }
      if (effectivePaymentStatus !== 'approved') continue;
      const cycle = subscription.payments.length;
      const expected = priceCents(subscription.plan, cycle, subscription.coupon);
      if (amountCents(payment.transaction_amount) !== expected || amountCents(invoice.transaction_amount) !== expected || invoice.currency_id !== 'MXN') {
        throw new BillingError('El importe cobrado requiere una revisión administrativa.', 409, 'PAYMENT_AMOUNT_MISMATCH');
      }
      const paidAt = asDate(payment.date_approved), debitDate = asDate(invoice.debit_date);
      if (!paidAt || !debitDate) throw new BillingError('La fecha del pago no es válida.', 502, 'PAYMENT_DATE');
      // Delayed notifications must not create a fresh period starting at notification time.
      const previous = subscription.payments.at(-1);
      const previousEnd = previous?.periodEnd || subscription.previousPaidUntil;
      const periodStart = previousEnd && previousEnd > debitDate ? new Date(previousEnd) : debitDate;
      const previousAnchor = previous?.anchorDay || previous?.periodStart.getUTCDate();
      const monthEnd = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + 1, 0)).getUTCDate();
      const anchorDay = previousAnchor && Math.min(previousAnchor, monthEnd) === periodStart.getUTCDate() ? previousAnchor : periodStart.getUTCDate();
      subscription.payments.push({ invoiceId: String(invoice.id), paymentId: String(payment.id), cycle, anchorDay,
        amountCents: expected, status: effectivePaymentStatus, paidAt, periodStart,
        periodEnd: addMonths(periodStart, subscription.plan === 'annual' ? 12 : 1, anchorDay), providerUpdatedAt: updatedAt, verifiedAt: now() });
      if (paymentEnvironment === 'test_account' || paymentEnvironment === 'production') verifiedLiveModePayment = true;
    }
    subscription.paidCycles = subscription.payments.length;
    const validPeriods = subscription.payments.filter(payment => payment.status === 'approved');
    subscription.paidUntil = validPeriods.length ? new Date(Math.max(...validPeriods.map(payment => payment.periodEnd.getTime()))) : undefined;
    subscription.nextAmountCents = priceCents(subscription.plan, subscription.paidCycles, subscription.coupon);
    if (subscription.paidCycles) await consumeCoupon(subscription);
    if (remote.payer_id) subscription.providerPayerId = String(remote.payer_id);
    let workspace = await Workspace.findById(subscription.workspaceId);
    const currentSubscription = workspace && String(workspace.billingSubscriptionId) === String(subscription._id);
    const renewalCandidate = workspace && String(workspace.billingSubscriptionId) === String(subscription.renewalOf);
    if (subscription.removalRequestedAt || (!workspace && (subscription.workspaceActivatedAt || subscription.renewalOf)) ||
        (workspace && (workspace.deleting || workspace.status === 'closed' || workspace.accessType === 'free' || (!currentSubscription && !renewalCandidate)))) subscription.desiredStatus = 'canceled';
    if (workspace?.status === 'suspended' && subscription.desiredStatus !== 'canceled') subscription.desiredStatus = 'paused';
    if (remote.status === 'pending' && subscription.checkoutExpiresAt <= now()) subscription.desiredStatus = 'canceled';
    if (legacyModeReview && verifiedLiveModePayment && !workspace && subscription.paidUntil > now() &&
        subscription.desiredStatus === 'paused' && remote.status === 'paused') {
      // Recover the first payment blocked by the old live_mode check. Resuming
      // now could debit again, so retain the pause until the verified period ends.
      subscription.resumeAt = subscription.paidUntil;
    }
    if (subscription.resumeAt && subscription.resumeAt <= now() && workspace?.status === 'active' && subscription.desiredStatus === 'paused') {
      subscription.desiredStatus = 'authorized';
      subscription.resumeAt = undefined;
    }
    if (['canceled', 'cancelled'].includes(remote.status)) {
      subscription.status = 'cancelled';
      subscription.desiredStatus = 'canceled';
      if (!subscription.paidCycles) await releaseCoupon(subscription);
    } else if (subscription.desiredStatus === 'canceled' || subscription.desiredStatus === 'paused' || subscription.desiredStatus === 'authorized') {
      if (remote.status !== subscription.desiredStatus) {
        // A resume can trigger an immediate debit: set its correct price while still paused.
        if (subscription.desiredStatus === 'authorized') remote = await applyNextPrice(subscription, remote);
        remote = await mutateProvider(subscription, () => client.update(subscription.providerId, { status: subscription.desiredStatus }));
        assertRemote(subscription, remote);
      }
    }
    if (remote.status === 'authorized') {
      // A later pause made by the subscriber in Mercado Pago must remain paused.
      if (subscription.desiredStatus === 'authorized') subscription.desiredStatus = undefined;
    }
    subscription.providerStatus = remote.status;
    subscription.providerAmountCents = amountCents(remote.auto_recurring.transaction_amount);
    subscription.nextPaymentAt = asDate(remote.next_payment_date);
    subscription.status = ['canceled', 'cancelled'].includes(remote.status) ? 'cancelled' : remote.status === 'paused' ? 'paused' : remote.status === 'authorized' ?
      (subscription.paidCycles && (!subscription.paidUntil || subscription.paidUntil <= now()) ? 'past_due' : 'authorized') : 'pending';
    if (subscription.status === 'cancelled' && !subscription.paidCycles) await releaseCoupon(subscription);
    if (subscription.status === 'cancelled') subscription.renewalKey = undefined;
    subscription.lastError = undefined;
    subscription.nextReconcileAt = new Date(now().getTime() + (subscription.status === 'cancelled' ? 3600000 : 60000));
    await persistSubscription(subscription);
    // A return URL or an authorized mandate is not proof of payment. Provision
    // only after verified invoices, amount, currency, owner and environment.
    if (!workspace && !subscription.removalRequestedAt && !subscription.renewalOf && subscription.paidUntil > now()) {
      await subscription.$locals.billingLease.guard();
      workspace = await Workspace.findOneAndUpdate({ _id: subscription.workspaceId }, { $setOnInsert: {
        name: subscription.workspaceName, ownerId: subscription.ownerId, createdBy: subscription.ownerId,
        members: [subscription.ownerId], admins: [], accessType: 'subscription', status: 'active',
        paidUntil: subscription.paidUntil, billingSubscriptionId: subscription._id
      } }, { upsert: true, new: true, runValidators: true });
    }
    if (workspace && renewalCandidate && !workspace.deleting && workspace.status === 'active' &&
        !subscription.removalRequestedAt && subscription.paidUntil > now()) {
      await subscription.$locals.billingLease.guard();
      workspace = await Workspace.findOneAndUpdate({ _id: workspace._id, billingSubscriptionId: subscription.renewalOf, deleting: false, status: 'active' },
        { $set: { billingSubscriptionId: subscription._id }, $max: { paidUntil: subscription.paidUntil } }, { new: true });
      if (workspace) notifyWorkspace(workspace._id);
    }
    if (workspace && String(workspace.billingSubscriptionId) === String(subscription._id) && !workspace.deleting && !subscription.removalRequestedAt) {
      if (!subscription.workspaceActivatedAt && workspace.status === 'active') {
        subscription.workspaceActivatedAt = now();
        await persistSubscription(subscription);
      }
      const entitlementChanged = (workspace.paidUntil?.getTime() || 0) !== (subscription.paidUntil?.getTime() || 0);
      const activate = workspace.status === 'pending' && subscription.paidUntil > now();
      if (entitlementChanged || activate) {
        await subscription.$locals.billingLease.guard();
        const update = subscription.paidUntil ? { $set: { paidUntil: subscription.paidUntil } } : { $unset: { paidUntil: 1 } };
        if (activate) update.$set = { ...update.$set, status: 'active' };
        await Workspace.updateOne({ _id: workspace._id, status: workspace.status }, update);
        notifyWorkspace(workspace._id);
      }
    }
    // A future renewal update must not withhold access to an already verified payment.
    // If it fails, reconcile() persists the error and the worker retries the price change.
    if (remote.status === 'authorized') {
      remote = await applyNextPrice(subscription, remote);
      subscription.providerAmountCents = amountCents(remote.auto_recurring.transaction_amount);
      await persistSubscription(subscription);
    }
    return subscription;
  }
  async function reconcile(id, options = {}) {
    assertPaymentsAvailable(client.config);
    return withLock(id, async subscription => {
      try {
        if (subscription.removalRequestedAt && !subscription.removedAt) {
          await setStatusLocked(subscription, 'canceled');
          await finishRemoval(subscription);
          return subscription;
        }
        if (subscription.desiredStatus === 'canceled' && subscription.status !== 'cancelled') {
          await setStatusLocked(subscription, 'canceled');
        }
        return await reconcileLocked(subscription, options);
      }
      catch (error) {
        if (error.code !== 'CHECKOUT_CONFIRMING' || !subscription.lastError) subscription.lastError = error.code || 'RECONCILE_ERROR';
        subscription.nextReconcileAt = new Date(now().getTime() + 60000);
        if (subscription.desiredStatus !== 'canceled' && subscription.status !== 'cancelled' &&
            ['PAYMENT_AMOUNT_MISMATCH', 'PAYMENT_MISMATCH', 'PROVIDER_MISMATCH', 'DUPLICATE_PROVIDER_SUBSCRIPTION', 'INVOICE_MISMATCH', 'INVOICE_PAYMENT_CHANGED', 'COUPON_PAYMENT_REVIEW'].includes(error.code)) {
          subscription.status = 'review';
          subscription.desiredStatus = 'paused';
          if (subscription.providerId) {
            try { await mutateProvider(subscription, () => client.update(subscription.providerId, { status: 'paused' })); }
            catch { /* persisted desiredStatus is retried by the worker */ }
          }
        }
        await persistSubscription(subscription);
        throw error;
      }
    });
  }
  async function setStatusLocked(subscription, desiredStatus, resumeAt = null) {
      subscription.desiredStatus = desiredStatus;
      subscription.resumeAt = resumeAt || undefined;
      subscription.nextReconcileAt = now();
      await persistSubscription(subscription);
      let remote = await ensureProviderSubscription(subscription);
      if (remote) assertRemote(subscription, remote);
      if (remote && ['canceled', 'cancelled'].includes(remote.status)) {
        subscription.providerStatus = remote.status;
        subscription.status = 'cancelled';
        subscription.desiredStatus = 'canceled';
        subscription.resumeAt = undefined;
        await persistSubscription(subscription);
        if (desiredStatus !== 'canceled') throw new BillingError('La suscripción fue cancelada en Mercado Pago y no se puede reactivar.', 409, 'SUBSCRIPTION_CANCELLED');
      } else if (remote) {
        if (desiredStatus === 'authorized') remote = await applyNextPrice(subscription, remote);
        const result = await mutateProvider(subscription, () => client.update(remote.id, { status: desiredStatus }));
        assertRemote(subscription, result);
        if (result.status !== desiredStatus) throw new BillingError('El proveedor no confirmó el cambio de suscripción.', 502, 'STATUS_NOT_APPLIED');
      }
      subscription.providerStatus = desiredStatus;
      subscription.status = desiredStatus === 'canceled' ? 'cancelled' : desiredStatus;
      if (desiredStatus === 'canceled') subscription.renewalKey = undefined;
      if (desiredStatus === 'authorized') subscription.desiredStatus = undefined;
      subscription.lastError = undefined;
      await persistSubscription(subscription);
      if (desiredStatus === 'canceled' && !subscription.paidCycles) await releaseCoupon(subscription);
      return subscription;
  }
  async function setStatus(id, desiredStatus, resumeAt = null) {
    // Cancellation intent must survive a provider outage or disabled payments.
    if (desiredStatus !== 'canceled') assertPaymentsAvailable(client.config);
    return withLock(id, subscription => setStatusLocked(subscription, desiredStatus, resumeAt));
  }
  async function review(id) {
    try { return { subscription: await serializeSubscription(await reconcile(id)) }; }
    catch (error) {
      if (!/^(PROVIDER_(?:\d+|TIMEOUT|NETWORK|RESPONSE)$|BILLING_BUSY$|BILLING_LEASE_LOST$|CHECKOUT_CONFIRMING$|PAYMENTS_UNAVAILABLE$|PRICE_NOT_APPLIED$)/.test(error.code || '')) throw error;
      const subscription = await Subscription.findById(id);
      if (!subscription) throw error;
      return { pending: true, subscription: await serializeSubscription(subscription) };
    }
  }
  async function cancelRenewal(id) {
    try { return { subscription: await serializeSubscription(await setStatus(id, 'canceled')) }; }
    catch (error) {
      const subscription = await Subscription.findById(id);
      if (!subscription || subscription.desiredStatus !== 'canceled' ||
          !/^(PROVIDER_|PAYMENTS_UNAVAILABLE$|STATUS_NOT_APPLIED$|CHECKOUT_CONFIRMING$)/.test(error.code || '')) throw error;
      return { pending: true, subscription: await serializeSubscription(subscription) };
    }
  }
  async function removeWorkspace(id) {
    await Workspace.updateOne({ _id: id }, { $set: { deleting: true } });
    // Fence running workers before deleting data. Payment records remain only to
    // finish cancellations and prevent late notifications from recreating data.
    await Subscription.updateMany({ workspaceId: id, removedAt: null }, {
      $set: { removalKind: 'workspace', removalRequestedAt: now(), desiredStatus: 'canceled', nextReconcileAt: now() },
      $unset: { resumeAt: 1 }, $inc: { __v: 1 }
    });
    await purgeWorkspace(id);
    const subscriptions = await Subscription.find({ workspaceId: id, removedAt: null }).select('_id');
    for (const subscription of subscriptions) {
      try { await remove(subscription._id, 'workspace'); }
      catch (error) { console.warn('TABLEU workspace cancellation:', error.code || 'CANCELLATION_PENDING'); }
    }
    const pending = Boolean(await Subscription.exists({ workspaceId: id, removedAt: null }));
    return { deleted: true, pending, message: pending
      ? 'Espacio eliminado permanentemente. Seguimos confirmando la cancelación de sus próximos cobros. No se genera un reembolso automático.'
      : 'Espacio eliminado permanentemente. Sus próximas renovaciones están canceladas. No se genera un reembolso automático.' };
  }
  async function finishRemoval(subscription) {
    if (subscription.status !== 'cancelled') return;
    await subscription.$locals.billingLease.guard();
    const workspace = await Workspace.findById(subscription.workspaceId);
    if (subscription.removalKind === 'workspace') {
      if (await Subscription.exists({ workspaceId: subscription.workspaceId, _id: { $ne: subscription._id }, status: { $ne: 'cancelled' } })) return;
      if (workspace) await purgeWorkspace(workspace._id);
    } else if (workspace && String(workspace.billingSubscriptionId) === String(subscription._id) && workspace.status === 'pending') {
      await purgeWorkspace(workspace._id);
    }
    subscription.removedAt = now();
    await persistSubscription(subscription);
  }
  async function remove(id, kind = 'purchase') {
    return withLock(id, async subscription => {
      if (subscription.removedAt) return subscription;
      if (kind === 'purchase' && subscription.paidCycles) throw new BillingError('Esta compra ya tiene pagos. Elimina el espacio desde Mis espacios.', 409, 'PURCHASE_PAID');
      subscription.removalKind = kind;
      subscription.removalRequestedAt ||= now();
      subscription.desiredStatus = 'canceled';
      subscription.resumeAt = undefined;
      subscription.nextReconcileAt = now();
      await persistSubscription(subscription);
      if (kind === 'workspace') {
        await Workspace.updateOne({ _id: subscription.workspaceId, billingSubscriptionId: subscription._id }, { $set: { deleting: true } });
        notifyWorkspace(subscription.workspaceId);
      }
      try {
        await setStatusLocked(subscription, 'canceled');
        await finishRemoval(subscription);
      } catch (error) {
        subscription.lastError = error.code || 'REMOVAL_ERROR';
        subscription.nextReconcileAt = new Date(now().getTime() + 60000);
        await persistSubscription(subscription);
      }
      return subscription;
    });
  }
  async function restart(owner, previous, body) {
    const workspace = await Workspace.findOne({ _id: previous.workspaceId, ownerId: owner._id, deleting: false,
      status: 'active', accessType: 'subscription', billingSubscriptionId: previous._id });
    if (!workspace || previous.status !== 'cancelled' || previous.removalRequestedAt) throw new BillingError('Este espacio no puede reactivarse desde esta suscripción.', 409, 'RENEWAL_UNAVAILABLE');
    return checkout(owner, { name: workspace.name, plan: previous.plan, requestId: body.requestId }, { previous, workspace });
  }
  return { checkout, reconcile, review, cancelRenewal, setStatus, remove, removeWorkspace, restart, getCoupon, quote: async (plan, code) => quotePlan(assertPlan(plan), await getCoupon(code)) };
}

export const billingService = () => createBillingService();

export const ensureBillingIndexes = async () => {
  await Promise.all([Subscription.init(), Coupon.init(), BillingWebhook.init()]);
  // Keep payment history when a cancelled mandate is replaced for the same space.
  const indexes = await Subscription.collection.indexes();
  if (indexes.some(index => index.name === 'workspaceId_1' && index.unique)) {
    await Subscription.collection.dropIndex('workspaceId_1').catch(error => { if (error.code !== 27) throw error; });
  }
};

export async function processBillingWebhook(event, service = billingService(), client = createMercadoPagoClient()) {
  let providerId, forcePaymentId;
  if (event.topic === 'subscription_preapproval') providerId = event.resourceId;
  else if (event.topic === 'subscription_authorized_payment') {
    const invoice = await client.invoice(event.resourceId);
    providerId = invoice.preapproval_id;
    if (invoice.payment?.id) forcePaymentId = String(invoice.payment.id);
  }
  else if (event.topic === 'payment') {
    const existing = await Subscription.findOne({ 'payments.paymentId': event.resourceId });
    if (existing) return service.reconcile(existing._id, { forcePaymentId: event.resourceId });
    const payment = await client.payment(event.resourceId);
    const reference = payment.external_reference;
    if (mongoose.isObjectIdOrHexString(reference)) {
      const subscription = await Subscription.findById(reference);
      if (subscription) return service.reconcile(subscription._id, { forcePaymentId: event.resourceId });
    }
    // New subscription invoices also emit subscription_authorized_payment; recurring reconciliation recovers missing notifications.
    return null;
  }
  if (!providerId) return null;
  const subscription = await Subscription.findOne({ providerId: String(providerId) });
  if (!subscription) return null;
  return service.reconcile(subscription._id, { forcePaymentId });
}

export function startBillingReconciliation() {
  if (!paymentConfiguration().available) return () => {};
  let busy = false, stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const service = billingService();
      for (let index = 0; index < 20 && !stopped; index++) {
        const token = randomUUID(), now = new Date();
        const event = await BillingWebhook.findOneAndUpdate({ state: 'pending', nextAttemptAt: { $lte: now },
          $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] },
          { $set: { lockUntil: new Date(Date.now() + 180000), lockToken: token }, $inc: { attempts: 1 } }, { new: true });
        if (!event) break;
        try {
          await processBillingWebhook(event, service);
          await BillingWebhook.updateOne({ _id: event._id, lockToken: token }, { $set: { state: 'done', completedAt: new Date() }, $unset: { lockUntil: 1, lockToken: 1, lastError: 1 } });
        } catch (error) {
          await BillingWebhook.updateOne({ _id: event._id, lockToken: token }, { $set: { nextAttemptAt: new Date(Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(event.attempts, 7))), lastError: error.code || 'RECONCILE_ERROR' }, $unset: { lockUntil: 1, lockToken: 1 } });
        }
      }
      const due = await Subscription.find({ nextReconcileAt: { $lte: new Date() } }).sort({ nextReconcileAt: 1 }).limit(20).select('_id');
      for (const subscription of due) {
        if (stopped) break;
        try { await service.reconcile(subscription._id); }
        catch (error) { if (error.code !== 'BILLING_BUSY') console.warn('TABLEU billing reconciliation:', error.code || 'RECONCILE_ERROR'); }
      }
    } catch (error) { console.warn('TABLEU billing worker:', error.code || error.name); }
    finally { busy = false; }
  };
  const timer = setInterval(tick, 30000);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
