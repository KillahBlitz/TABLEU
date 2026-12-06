import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, access, unlink } from 'node:fs/promises';
import path from 'node:path';
import mongoose from 'mongoose';
import Workspace from './src/models/Workspace.js';
import User from './src/models/User.js';
import Coupon from './src/models/Coupon.js';
import Subscription from './src/models/Subscription.js';
import BillingWebhook from './src/models/BillingWebhook.js';
import Role from './src/models/Role.js';
import Upload from './src/models/Upload.js';
import { uploadDir } from './src/config/storage.js';
import { createBillingService, processBillingWebhook, ensureBillingIndexes, serializeSubscription } from './src/services/billingService.js';
import { manageWorkspace, listPlatformWorkspaces } from './src/controllers/platformController.js';
import { getWorkspaces, deleteWorkspace } from './src/controllers/workspaceController.js';
import { deletePurchase, restartSubscription } from './src/controllers/billingController.js';
import { BillingError } from './src/services/billingPricing.js';

const uri = process.env.TEST_MONGO_URI;
assert.match(uri || '', /^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/, 'Usa un MongoDB temporal local sin nombre de base.');
const database = 'tableu_test_billing_' + randomBytes(8).toString('hex');
const testFile = path.join(uploadDir, database + '.txt');
const config = { available: true, environment: 'sandbox', origin: 'https://tableu.example.test' };
let instant = new Date('2027-01-05T12:00:00Z');
const now = () => new Date(instant);
const remotes = new Map(), invoices = new Map(), payments = new Map();
let createCount = 0, paymentReads = 0, amountUpdates = [], providerUpdates = [], failNextUpdate = false, failCreateResponse = false;
let sellerProfile = { id: 100, tags: ['normal'] }, sellerReads = 0;
const clone = value => structuredClone(value);
const client = {
  config,
  async create(body) {
    createCount++;
    const id = 'remote-' + body.external_reference;
    const remote = { ...body, id, collector_id: 100, payer_id: 200, init_point: 'https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=' + id };
    remotes.set(id, remote);
    invoices.set(id, []);
    if (failCreateResponse) { failCreateResponse = false; throw Object.assign(new Error('Response lost after accepted creation'), { code: 'PROVIDER_TIMEOUT' }); }
    return clone(remote);
  },
  async get(id) { assert.ok(remotes.has(id)); return clone(remotes.get(id)); },
  async update(id, body) {
    if (failNextUpdate) { failNextUpdate = false; throw Object.assign(new Error('Temporary provider failure'), { code: 'PROVIDER_503' }); }
    const remote = remotes.get(id);
    providerUpdates.push(clone(body));
    if (body.status) remote.status = body.status;
    if (body.auto_recurring) {
      Object.assign(remote.auto_recurring, body.auto_recurring);
      amountUpdates.push(body.auto_recurring.transaction_amount);
    }
    return clone(remote);
  },
  async findByReference(ref) { return { results: [...remotes.values()].filter(item => item.external_reference === ref).map(clone) }; },
  async invoices(id) { return clone(invoices.get(id)); },
  async payment(id) { paymentReads++; return clone(payments.get(String(id))); },
  async user(id) { assert.equal(String(id), '100'); sellerReads++; return clone(sellerProfile); },
  async invoice(id) { return clone([...invoices.values()].flat().find(item => String(item.id) === String(id))); }
};
const billing = createBillingService({ client, now });
async function addPayment(subscription, { amount, date, status = 'approved', liveMode = false, collector = 100 } = {}) {
  const id = String(100000 + payments.size), invoiceId = String(200000 + payments.size);
  const paidAt = new Date(date).toISOString();
  const payment = { id, transaction_amount: amount, currency_id: 'MXN', status, live_mode: liveMode,
    collector_id: collector, payer: { id: 200 }, external_reference: String(subscription._id), date_approved: paidAt, date_last_updated: paidAt };
  const invoice = { id: invoiceId, preapproval_id: subscription.providerId, external_reference: String(subscription._id),
    transaction_amount: amount, currency_id: 'MXN', debit_date: paidAt, date_created: paidAt, payment: { id, status } };
  payments.set(id, payment);
  invoices.get(subscription.providerId).push(invoice);
  return payment;
}
try {
  await mongoose.connect(uri, { dbName: database });
  await Promise.all([Workspace.init(), User.init(), Coupon.init(), Subscription.init(), BillingWebhook.init()]);
  await Subscription.collection.createIndex({ workspaceId: 1 }, { name: 'workspaceId_1', unique: true });
  await ensureBillingIndexes();
  assert.ok(!(await Subscription.collection.indexes()).some(index => index.name === 'workspaceId_1'), 'Legacy unique workspace index migrates without removing subscriptions');
  const owner = await User.create({ name: 'Owner A', email: 'owner-a@example.test', password: randomBytes(24).toString('hex'), role: 'owner' });
  const other = await User.create({ name: 'Owner B', email: 'owner-b@example.test', password: randomBytes(24).toString('hex'), role: 'owner' });
  const member = { _id: new mongoose.Types.ObjectId(), role: 'member' };
  await assert.rejects(billing.checkout(member, {}), error => error.status === 403);
  await Coupon.create({ code: 'ONLY10', kind: 'percent', value: 10, maxUses: 1, createdBy: owner._id });
  const requestA = { name: 'Equipo A', plan: 'monthly', couponCode: 'ONLY10', requestId: randomUUID() };
  const requestB = { name: 'Equipo B', plan: 'monthly', couponCode: 'ONLY10', requestId: randomUUID() };
  const concurrent = await Promise.allSettled([billing.checkout(owner, requestA), billing.checkout(other, requestB)]);
  assert.equal(concurrent.filter(item => item.status === 'fulfilled').length, 1, 'Only one checkout can reserve the last coupon use');
  const winner = concurrent[0].status === 'fulfilled' ? owner : other;
  const input = concurrent[0].status === 'fulfilled' ? requestA : requestB;
  let purchase = await billing.checkout(winner, input);
  let subscription = await Subscription.findById(purchase.subscription._id);
  assert.equal(createCount, 1, 'Retry reuses one provider subscription');
  assert.equal(remotes.get(subscription.providerId).back_url, 'https://tableu.example.test/espacios', 'Return URL leaves provider query parameters separate from account subscription IDs');
  assert.equal(await Workspace.countDocuments({ _id: subscription.workspaceId }), 0, 'Checkout does not provision a workspace');
  assert.equal(await Workspace.findById(subscription.workspaceId), null);
  assert.equal((await Coupon.findOne({ code: 'ONLY10' })).usedBy.length, 0, 'Starting checkout is not a completed use');
  await assert.rejects(billing.checkout(winner, { ...input, name: 'Changed' }), error => error.code === 'IDEMPOTENCY_CONFLICT');
  remotes.get(subscription.providerId).status = 'authorized';
  await billing.reconcile(subscription._id);
  assert.equal(await Workspace.findById(subscription.workspaceId), null, 'Authorization alone never provisions a workspace');
  const savedInvoices = client.invoices;
  client.invoices = async () => { throw new BillingError('Unavailable', 502, 'PROVIDER_503'); };
  const confirming = await billing.review(subscription._id);
  assert.equal(confirming.pending, true);
  assert.equal(confirming.subscription.paymentState, 'pending');
  assert.equal(confirming.subscription.needsReview, false, 'A delayed provider response is not a rejected payment');
  client.invoices = savedInvoices;
  const createsBeforeReturn = createCount;
  const returnedCheckout = await billing.checkout(winner, input);
  assert.equal(returnedCheckout.checkoutUrl, undefined, 'A returning buyer is not redirected to pay an already authorized mandate');
  assert.equal(returnedCheckout.subscription.canContinuePayment, false);
  assert.equal(createCount, createsBeforeReturn);
  const p1 = await addPayment(subscription, { amount: 135, date: instant });
  failNextUpdate = true;
  await assert.rejects(billing.reconcile(subscription._id), error => error.code === 'PROVIDER_503');
  assert.equal((await Workspace.findById(subscription.workspaceId)).status, 'active', 'A failed future price update does not withhold the paid workspace');
  assert.equal((await Subscription.findById(subscription._id)).paidCycles, 1);
  failNextUpdate = true;
  const confirmedWithRetry = await billing.review(subscription._id);
  assert.equal(confirmedWithRetry.subscription.paymentState, 'confirmed');
  assert.equal(confirmedWithRetry.subscription.needsReview, false, 'A future price update cannot turn a confirmed payment into an error');
  assert.equal(confirmedWithRetry.subscription.renewalNeedsAttention, true);
  await billing.reconcile(subscription._id);
  subscription = await Subscription.findById(subscription._id);
  assert.equal(subscription.paidCycles, 1);
  assert.equal(subscription.nextAmountCents, 13000);
  assert.equal((await Workspace.findById(subscription.workspaceId)).status, 'active');
  assert.equal((await Coupon.findOne({ code: 'ONLY10' })).usedBy.length, 1);
  assert.equal((await Coupon.findOne({ code: 'ONLY10' })).reservations.length, 0);
  const readsBeforeWebhook = paymentReads;
  await processBillingWebhook({ topic: 'payment', resourceId: p1.id }, billing, client);
  assert.equal(paymentReads, readsBeforeWebhook + 1, 'A signed payment event bypasses the history cache');
  const readsAfterWebhook = paymentReads;
  await billing.reconcile(subscription._id);
  assert.equal(paymentReads, readsAfterWebhook, 'Unchanged payment history is not fetched again every minute');
  assert.equal((await Subscription.findById(subscription._id)).paidCycles, 1, 'Repeated and out-of-order events never extend paid access');
  instant = new Date('2027-02-05T12:00:00Z');
  await addPayment(subscription, { amount: 130, date: instant });
  failNextUpdate = true;
  await assert.rejects(billing.reconcile(subscription._id), error => error.code === 'PROVIDER_503');
  assert.equal((await Subscription.findById(subscription._id)).lastError, 'PROVIDER_503');
  assert.equal((await Workspace.findById(subscription.workspaceId)).paidUntil.toISOString(), '2027-03-05T12:00:00.000Z', 'Verified renewal extends access even when its next price update must retry');
  await billing.reconcile(subscription._id);
  subscription = await Subscription.findById(subscription._id);
  assert.equal(subscription.paidCycles, 2);
  assert.equal(subscription.nextAmountCents, 11000, 'A failed price change retries durably');
  instant = new Date('2027-03-05T12:00:00Z');
  await addPayment(subscription, { amount: 110, date: instant });
  await billing.reconcile(subscription._id);
  assert.equal((await Subscription.findById(subscription._id)).nextAmountCents, 10000);
  instant = new Date('2027-04-05T12:00:00Z');
  const p4 = await addPayment(subscription, { amount: 100, date: instant });
  await billing.reconcile(subscription._id);
  assert.equal((await Subscription.findById(subscription._id)).nextAmountCents, 10000);
  payments.get(p4.id).status = 'refunded';
  payments.get(p4.id).date_last_updated = '2027-04-06T12:00:00Z';
  instant = new Date('2027-04-06T12:00:00Z');
  await billing.reconcile(subscription._id);
  assert.equal((await Workspace.findById(subscription.workspaceId)).paidUntil.toISOString(), '2027-04-05T12:00:00.000Z', 'A refunded current period no longer grants access');
  const paidUntil = (await Subscription.findById(subscription._id)).paidUntil;
  await billing.setStatus(subscription._id, 'canceled');
  assert.equal(remotes.get(subscription.providerId).status, 'canceled');
  assert.deepEqual((await Subscription.findById(subscription._id)).paidUntil, paidUntil, 'Cancellation preserves historical paid entitlement');

  const annualPurchase = await billing.checkout(owner, { name: 'Anual', plan: 'annual', requestId: randomUUID() });
  let annual = await Subscription.findById(annualPurchase.subscription._id);
  remotes.get(annual.providerId).status = 'authorized';
  await addPayment(annual, { amount: 1200, date: '2027-04-06T12:00:00Z' });
  await billing.reconcile(annual._id);
  annual = await Subscription.findById(annual._id);
  assert.equal(annual.paidUntil.toISOString(), '2028-04-06T12:00:00.000Z');
  const trialUntil = new Date('2028-06-06T12:00:00Z');
  await billing.setStatus(annual._id, 'paused', trialUntil);
  await Workspace.updateOne({ _id: annual.workspaceId }, { $set: { trialUntil } });
  assert.equal(remotes.get(annual.providerId).status, 'paused', 'Trial stops future provider charges');
  remotes.get(annual.providerId).auto_recurring.transaction_amount = 1500;
  const updateStart = providerUpdates.length;
  instant = new Date('2028-06-07T12:00:00Z');
  await billing.reconcile(annual._id);
  assert.deepEqual(providerUpdates.slice(updateStart).map(update => Object.keys(update)[0]), ['auto_recurring', 'status'], 'Correct price must be applied before resuming a potentially immediate debit');
  assert.equal(remotes.get(annual.providerId).status, 'authorized', 'Authorized subscription resumes only after gifted period');
  remotes.get(annual.providerId).status = 'paused';
  await billing.reconcile(annual._id);
  assert.equal(remotes.get(annual.providerId).status, 'paused', 'A later customer pause in Mercado Pago must not be undone by old resume intent');
  remotes.get(annual.providerId).status = 'canceled';
  await assert.rejects(billing.setStatus(annual._id, 'authorized'), error => error.code === 'SUBSCRIPTION_CANCELLED');
  assert.equal((await Subscription.findById(annual._id)).status, 'cancelled');

  const wrongPurchase = await billing.checkout(owner, { name: 'Wrong payment', plan: 'monthly', requestId: randomUUID() });
  const wrong = await Subscription.findById(wrongPurchase.subscription._id);
  remotes.get(wrong.providerId).status = 'authorized';
  await addPayment(wrong, { amount: 1, date: instant });
  await assert.rejects(billing.reconcile(wrong._id), error => error.code === 'PAYMENT_AMOUNT_MISMATCH');
  assert.equal(await Workspace.findById(wrong.workspaceId), null);
  assert.equal((await Subscription.findById(wrong._id)).status, 'review');
  assert.equal(remotes.get(wrong.providerId).status, 'paused');

  await Coupon.create({ code: 'EXPIRE', kind: 'fixed', value: 5, maxUses: 1, createdBy: owner._id });
  const abandoned = await billing.checkout(other, { name: 'Abandoned', plan: 'monthly', couponCode: 'EXPIRE', requestId: randomUUID() });
  const abandonedSub = await Subscription.findById(abandoned.subscription._id);
  instant = new Date(instant.getTime() + 25 * 3600000);
  await billing.reconcile(abandonedSub._id);
  assert.equal(remotes.get(abandonedSub.providerId).status, 'canceled');
  assert.equal((await Coupon.findOne({ code: 'EXPIRE' })).reservations.length, 0, 'Abandoned checkouts release their reservation after provider cancellation');
  const retryInput = { name: 'Lost response', plan: 'monthly', requestId: randomUUID() };
  failCreateResponse = true;
  const beforeCreate = createCount;
  await assert.rejects(billing.checkout(other, retryInput), error => error.code === 'PROVIDER_TIMEOUT');
  const recovered = await billing.checkout(other, retryInput);
  assert.ok(recovered.checkoutUrl);
  assert.equal(createCount, beforeCreate + 1, 'A lost provider response recovers by reference without duplicating subscriptions');

  const monthEndPurchase = await billing.checkout(owner, { name: 'Calendar anchor', plan: 'monthly', requestId: randomUUID() });
  const monthEnd = await Subscription.findById(monthEndPurchase.subscription._id);
  remotes.get(monthEnd.providerId).status = 'authorized';
  await addPayment(monthEnd, { amount: 150, date: '2027-01-31T12:00:00Z' });
  await billing.reconcile(monthEnd._id);
  await addPayment(monthEnd, { amount: 130, date: '2027-02-28T12:00:00Z' });
  await billing.reconcile(monthEnd._id);
  assert.equal((await Subscription.findById(monthEnd._id)).paidUntil.toISOString(), '2027-03-31T12:00:00.000Z', 'February must preserve the original month-end billing day');

  const wrongEnvironmentPurchase = await billing.checkout(owner, { name: 'Wrong environment', plan: 'monthly', requestId: randomUUID() });
  const wrongEnvironment = await Subscription.findById(wrongEnvironmentPurchase.subscription._id);
  remotes.get(wrongEnvironment.providerId).status = 'authorized';
  await addPayment(wrongEnvironment, { amount: 150, date: instant, liveMode: true });
  await billing.reconcile(wrongEnvironment._id);
  assert.ok(await Workspace.findById(wrongEnvironment.workspaceId), 'Devel accepts a verified real payment as well as test payments');
  assert.equal((await serializeSubscription(await Subscription.findById(wrongEnvironment._id))).paymentState, 'confirmed');

  const productionBilling = createBillingService({ client: { ...client, config: { ...config, environment: 'production' } }, now });
  for (const [name, liveMode, tags, accepted] of [
    ['Real production', true, ['normal'], true],
    ['Sandbox production', false, ['test_user'], false],
    ['Test-account production', true, ['test_user'], false]
  ]) {
    sellerProfile = { id: 100, tags };
    const result = await productionBilling.checkout(other, { name, plan: 'monthly', requestId: randomUUID() });
    const candidate = await Subscription.findById(result.subscription._id);
    remotes.get(candidate.providerId).status = 'authorized';
    await addPayment(candidate, { amount: 150, date: instant, liveMode });
    if (accepted) {
      await productionBilling.reconcile(candidate._id);
      assert.ok(await Workspace.findById(candidate.workspaceId));
    } else {
      await assert.rejects(productionBilling.reconcile(candidate._id), error => error.code === 'PAYMENT_MISMATCH');
      assert.equal(await Workspace.findById(candidate.workspaceId), null, 'Production never grants access for a test payment');
    }
  }
  sellerProfile = { id: 100, tags: ['normal'] };

  // Reproduce a test-account charge rejected by the former live_mode check.
  const testOwner = await User.create({ name: 'Test-account owner', email: 'test-account-owner@example.test', password: randomBytes(24).toString('hex'), role: 'owner' });
  let recoveryInstant = new Date(instant);
  const recoveryBilling = createBillingService({ client, now: () => new Date(recoveryInstant) });
  sellerProfile = { id: 100, tags: ['test_user'], user_type: 'normal' };
  const recoveryPurchase = await recoveryBilling.checkout(testOwner, { name: 'Paid test account', plan: 'monthly', requestId: randomUUID() });
  let recovery = await Subscription.findById(recoveryPurchase.subscription._id);
  remotes.get(recovery.providerId).status = 'paused';
  await Subscription.updateOne({ _id: recovery._id }, { $set: { status: 'review', lastError: 'PAYMENT_MISMATCH', desiredStatus: 'paused' } });
  const recoveredPayment = await addPayment(recovery, { amount: 150, date: recoveryInstant, liveMode: true });
  const updatesBeforeRecovery = providerUpdates.length, createsBeforeRecovery = createCount;
  await recoveryBilling.reconcile(recovery._id);
  recovery = await Subscription.findById(recovery._id);
  assert.equal(recovery.paidCycles, 1);
  assert.equal(recovery.lastError, undefined);
  assert.deepEqual(recovery.resumeAt, recovery.paidUntil);
  assert.equal((await Workspace.findById(recovery.workspaceId)).status, 'active');
  assert.equal((await serializeSubscription(recovery)).purchasePending, false);
  assert.equal((await serializeSubscription(recovery)).canContinuePayment, false);
  assert.equal(providerUpdates.length, updatesBeforeRecovery, 'Recovering an approved payment never resumes or charges the paused mandate immediately');
  assert.equal(createCount, createsBeforeRecovery, 'Recovery reuses the existing purchase and mandate');
  await processBillingWebhook({ topic: 'payment', resourceId: recoveredPayment.id }, recoveryBilling, client);
  assert.equal((await Subscription.findById(recovery._id)).paidCycles, 1, 'A repeated test-account event cannot grant a second month');
  assert.equal(providerUpdates.length, updatesBeforeRecovery);
  recoveryInstant = new Date(recovery.paidUntil);
  await recoveryBilling.reconcile(recovery._id);
  assert.deepEqual(providerUpdates.slice(updatesBeforeRecovery), [{ auto_recurring: { transaction_amount: 130, currency_id: 'MXN' } }, { status: 'authorized' }], 'Renewal waits for paid expiry and sets $130 before any potential debit');
  assert.equal((await Subscription.findById(recovery._id)).resumeAt, undefined);
  await addPayment(recovery, { amount: 130, date: recoveryInstant, liveMode: true });
  const readsBeforeRenewal = sellerReads;
  await recoveryBilling.reconcile(recovery._id);
  assert.equal(sellerReads, readsBeforeRenewal + 1, 'A reconciliation reuses its provider-verified seller profile');
  assert.equal((await Subscription.findById(recovery._id)).paidCycles, 2);
  assert.equal(remotes.get(recovery.providerId).auto_recurring.transaction_amount, 110);

  for (const state of ['manual-pause', 'suspended', 'cancelled']) {
    const input = await billing.checkout(testOwner, { name: state, plan: 'monthly', requestId: randomUUID() });
    const guarded = await Subscription.findById(input.subscription._id);
    await addPayment(guarded, { amount: 150, date: instant, liveMode: true });
    if (state === 'manual-pause') await billing.setStatus(guarded._id, 'paused');
    else {
      await Subscription.updateOne({ _id: guarded._id }, { $set: { status: 'review', lastError: 'PAYMENT_MISMATCH', desiredStatus: 'paused' } });
      remotes.get(guarded.providerId).status = state === 'cancelled' ? 'canceled' : 'paused';
      if (state === 'suspended') await Workspace.create({ _id: guarded.workspaceId, name: state, ownerId: testOwner._id, members: [testOwner._id], accessType: 'subscription', status: 'suspended', billingSubscriptionId: guarded._id });
    }
    await billing.reconcile(guarded._id);
    assert.equal((await Subscription.findById(guarded._id)).resumeAt, undefined, 'Recovery must preserve ' + state);
    assert.equal(remotes.get(guarded.providerId).status, state === 'cancelled' ? 'canceled' : 'paused');
    if (state === 'suspended') assert.equal((await Workspace.findById(guarded.workspaceId)).status, 'suspended');
  }

  const forgedPurchase = await billing.checkout(testOwner, { name: 'Wrong payer', plan: 'monthly', requestId: randomUUID() });
  const forged = await Subscription.findById(forgedPurchase.subscription._id);
  const forgedPayment = await addPayment(forged, { amount: 150, date: instant, liveMode: true });
  payments.get(forgedPayment.id).payer.id = 201;
  await assert.rejects(billing.reconcile(forged._id), error => error.code === 'PAYMENT_MISMATCH');
  assert.equal(await Workspace.findById(forged.workspaceId), null, 'A test seller does not bypass buyer verification');
  failNextUpdate = true;
  const cancelReview = await billing.cancelRenewal(forged._id);
  assert.equal(cancelReview.pending, true);
  await assert.rejects(billing.reconcile(forged._id), error => error.code === 'PAYMENT_MISMATCH');
  assert.equal(remotes.get(forged.providerId).status, 'canceled', 'Cancellation runs before payment review and cannot be replaced with a pause');
  assert.equal((await Subscription.findById(forged._id)).desiredStatus, 'canceled');
  sellerProfile = { id: 100, tags: ['normal'] };

  const latePurchase = await billing.checkout(owner, { name: 'Delayed notification', plan: 'monthly', requestId: randomUUID() });
  const late = await Subscription.findById(latePurchase.subscription._id);
  remotes.get(late.providerId).status = 'authorized';
  await addPayment(late, { amount: 150, date: '2027-01-10T12:00:00Z' });
  await billing.reconcile(late._id);
  assert.equal((await Subscription.findById(late._id)).paidUntil.toISOString(), '2027-02-10T12:00:00.000Z');
  assert.equal(await Workspace.findById(late.workspaceId), null, 'An old payment notification cannot grant a new month today');

  const invoiceForFourth = invoices.get(subscription.providerId).find(invoice => invoice.payment.id === p4.id);
  const replacementId = 'replaced-payment';
  payments.set(replacementId, { ...payments.get(p4.id), id: replacementId, status: 'approved' });
  invoiceForFourth.payment.id = replacementId;
  await assert.rejects(billing.reconcile(subscription._id), error => error.code === 'INVOICE_PAYMENT_CHANGED');
  assert.equal((await Subscription.findById(subscription._id)).payments.length, 4, 'A replacement payment on the same invoice cannot grant another period');

  const leasePurchase = await billing.checkout(owner, { name: 'Lease fencing', plan: 'monthly', requestId: randomUUID() });
  const leaseSubscription = await Subscription.findById(leasePurchase.subscription._id);
  remotes.get(leaseSubscription.providerId).status = 'authorized';
  remotes.get(leaseSubscription.providerId).auto_recurring.transaction_amount = 999;
  const originalInvoices = client.invoices;
  const updateCountBeforeStaleWorker = providerUpdates.length;
  client.invoices = async id => {
    if (id === leaseSubscription.providerId) await Subscription.updateOne({ _id: leaseSubscription._id }, {
      $set: { lockToken: 'new-operation', lockUntil: new Date(instant.getTime() + 180000), status: 'cancelled' }, $inc: { __v: 1 }
    });
    return originalInvoices(id);
  };
  await assert.rejects(billing.reconcile(leaseSubscription._id), error => error.code === 'BILLING_LEASE_LOST');
  const afterStaleWorker = await Subscription.findById(leaseSubscription._id);
  assert.equal(afterStaleWorker.status, 'cancelled');
  assert.equal(afterStaleWorker.lockToken, 'new-operation', 'An old worker cannot release the new operation lock');
  assert.equal(providerUpdates.length, updateCountBeforeStaleWorker, 'An old worker cannot mutate the provider after losing its lease');
  client.invoices = originalInvoices;
  await Subscription.updateOne({ _id: leaseSubscription._id }, { $unset: { lockToken: 1, lockUntil: 1 } });

  const heartbeatPurchase = await billing.checkout(owner, { name: 'Lease heartbeat', plan: 'monthly', requestId: randomUUID() });
  const heartbeatSubscription = await Subscription.findById(heartbeatPurchase.subscription._id);
  client.invoices = async id => { await new Promise(resolve => setTimeout(resolve, 500)); return originalInvoices(id); };
  const shortLease = createBillingService({ client, leaseMs: 150 });
  await shortLease.reconcile(heartbeatSubscription._id);
  assert.equal((await Subscription.findById(heartbeatSubscription._id)).lockToken, undefined, 'Heartbeat keeps a slow reconciliation safe beyond the original lease duration');
  client.invoices = originalInvoices;

  const outagePurchase = await billing.checkout(other, { name: 'Administrative block', plan: 'monthly', requestId: randomUUID() });
  const outageSubscription = await Subscription.findById(outagePurchase.subscription._id);
  await Workspace.create({ _id: outageSubscription.workspaceId, name: 'Legacy pending', ownerId: other._id, members: [other._id], status: 'pending', accessType: 'subscription', billingSubscriptionId: outageSubscription._id });
  const originalEnabled = process.env.MP_ENABLED;
  process.env.MP_ENABLED = 'false';
  let blockedResponse;
  const response = { json(value) { blockedResponse = value; return this; }, status(value) { this.statusCode = value; return this; } };
  await manageWorkspace({ params: { id: String(outageSubscription.workspaceId) }, user: { ...owner.toObject(), role: 'superAdmin' }, body: { action: 'suspend', reason: 'Abuse investigation' } }, response, error => { throw error; });
  const paidCustomerSpace = await Workspace.findById(recovery.workspaceId);
  const cancellationPayment = clone(payments.get(recovery.payments[0].paymentId));
  let administrativeCancellation;
  await manageWorkspace({ params: { id: String(recovery.workspaceId) }, user: { ...owner.toObject(), role: 'superAdmin' }, body: { action: 'cancelRenewal', reason: 'Customer requested cancellation' } }, {
    status(code) { assert.equal(code, 202); return this; }, json(value) { administrativeCancellation = value; }
  }, error => { throw error; });
  assert.equal(administrativeCancellation.billingPending, true);
  assert.equal(administrativeCancellation.members, undefined, 'Billing administration does not return customer membership');
  assert.equal((await Workspace.findById(recovery.workspaceId)).paidUntil.toISOString(), paidCustomerSpace.paidUntil.toISOString());
  await billing.reconcile(recovery._id);
  assert.equal((await Subscription.findById(recovery._id)).status, 'cancelled');
  assert.deepEqual(payments.get(recovery.payments[0].paymentId), cancellationPayment, 'Administrative cancellation never refunds a payment');
  if (originalEnabled === undefined) delete process.env.MP_ENABLED; else process.env.MP_ENABLED = originalEnabled;
  assert.equal((await Workspace.findById(outageSubscription.workspaceId)).status, 'suspended', 'Provider outage cannot prevent administrative access removal');
  assert.equal(blockedResponse.billingPending, true);
  assert.equal((await Subscription.findById(outageSubscription._id)).desiredStatus, 'canceled', 'Billing intent survives provider outage and is retried later');

  // Rejected requests can be corrected and retried; ambiguous requests must not duplicate charges.
  const originalCreate = client.create;
  const rejectedInput = { name: 'Rejected checkout', plan: 'monthly', requestId: randomUUID() };
  client.create = async () => { const error = new BillingError('Rejected', 502, 'PROVIDER_401'); error.creationRejected = true; throw error; };
  await assert.rejects(billing.checkout(other, rejectedInput), error => error.code === 'PROVIDER_401');
  const rejected = await Subscription.findOne({ requestId: rejectedInput.requestId });
  assert.equal(rejected.creationAttemptedAt, undefined);
  assert.equal(rejected.creationErrorCode, 'PROVIDER_401');
  assert.equal(await Workspace.findById(rejected.workspaceId), null);
  client.create = async () => { throw new Error('A worker must not retry rejected purchases'); };
  await billing.reconcile(rejected._id);
  client.create = originalCreate;
  config.testPayerEmail = 'sandbox-buyer@testuser.com';
  await billing.checkout(other, rejectedInput);
  const corrected = await Subscription.findById(rejected._id);
  assert.equal(corrected.payerEmail, config.testPayerEmail, 'A definite rejection allows correcting the buyer on the same purchase');
  assert.equal(remotes.get(corrected.providerId).payer_email, config.testPayerEmail);
  assert.equal((await User.findById(other._id)).email, other.email, 'Test identity never modifies the TABLEU account');
  config.testPayerEmail = 'another-buyer@testuser.com';
  const beforeExistingRetry = createCount;
  await billing.checkout(other, rejectedInput);
  assert.equal(createCount, beforeExistingRetry, 'An existing checkout is not recreated when the configured buyer changes');
  assert.equal((await Subscription.findById(rejected._id)).payerEmail, 'sandbox-buyer@testuser.com');
  await billing.remove(rejected._id);
  delete config.testPayerEmail;

  const uncertainInput = { name: 'Uncertain checkout', plan: 'monthly', requestId: randomUUID() };
  let unknownCreates = 0;
  client.create = async () => { unknownCreates++; throw new BillingError('Timeout', 502, 'PROVIDER_TIMEOUT'); };
  await assert.rejects(billing.checkout(other, uncertainInput), error => error.code === 'PROVIDER_TIMEOUT');
  const uncertain = await Subscription.findOne({ requestId: uncertainInput.requestId });
  config.testPayerEmail = 'sandbox-buyer@testuser.com';
  await assert.rejects(billing.checkout(other, uncertainInput), error => error.code === 'CHECKOUT_CONFIRMING');
  assert.equal(unknownCreates, 1);
  assert.equal((await Subscription.findById(uncertain._id)).payerEmail, other.email, 'An ambiguous charge retains the original buyer until reconciliation');
  delete config.testPayerEmail;
  await billing.remove(uncertain._id);
  assert.equal((await Subscription.findById(uncertain._id)).removedAt, undefined, 'Unknown acceptance is not reported as a confirmed cancellation');
  const recoveredRemote = await originalCreate({ external_reference: String(uncertain._id), payer_email: other.email, status: 'pending',
    auto_recurring: { frequency: 1, frequency_type: 'months', currency_id: 'MXN', transaction_amount: 150 } });
  client.create = originalCreate;
  await billing.reconcile(uncertain._id);
  assert.ok((await Subscription.findById(uncertain._id)).removedAt);
  assert.equal(remotes.get(recoveredRemote.id).status, 'canceled', 'Late discovery cancels the original mandate without another POST');

  config.testPayerEmail = 'sandbox-buyer@testuser.com';
  const testBuyerPurchase = await billing.checkout(other, { name: 'Test buyer', plan: 'monthly', requestId: randomUUID(), payerEmail: 'forged@example.test' });
  const testBuyerSubscription = await Subscription.findById(testBuyerPurchase.subscription._id);
  assert.equal(remotes.get(testBuyerSubscription.providerId).payer_email, config.testPayerEmail, 'New sandbox checkouts use the server-configured buyer, never a request-body override');
  await billing.remove(testBuyerSubscription._id);
  config.environment = 'production';
  const realBuyerPurchase = await billing.checkout(other, { name: 'Real buyer', plan: 'monthly', requestId: randomUUID() });
  const realBuyerSubscription = await Subscription.findById(realBuyerPurchase.subscription._id);
  assert.equal(remotes.get(realBuyerSubscription.providerId).payer_email, other.email, 'Production ignores a leftover test buyer configuration');
  await billing.remove(realBuyerSubscription._id);
  config.environment = 'sandbox';
  delete config.testPayerEmail;

  // Restarting after cancellation uses a new mandate and preserves the old ledger and paid time.
  const restartInput = { requestId: randomUUID() };
  const restartBase = await billing.checkout(other, { name: 'Restartable', plan: 'monthly', requestId: randomUUID() });
  let previous = await Subscription.findById(restartBase.subscription._id);
  remotes.get(previous.providerId).status = 'authorized';
  await addPayment(previous, { amount: 150, date: instant });
  await billing.reconcile(previous._id);
  const paymentBeforeCancel = clone(payments.get((await Subscription.findById(previous._id)).payments[0].paymentId));
  failNextUpdate = true;
  const cancelPending = await billing.cancelRenewal(previous._id);
  assert.equal(cancelPending.pending, true);
  assert.equal(cancelPending.subscription.cancellationPending, true);
  await billing.reconcile(previous._id);
  previous = await Subscription.findById(previous._id);
  assert.equal(previous.status, 'cancelled', 'Durable cancellation retries after a provider outage');
  assert.deepEqual(payments.get(previous.payments[0].paymentId), paymentBeforeCancel, 'Canceling a mandate never changes or refunds its approved payment');
  const previousUntil = previous.paidUntil;
  const restarted = await billing.restart(other, previous, restartInput);
  const retryRestart = await billing.restart(other, previous, restartInput);
  assert.equal(String(restarted.subscription._id), String(retryRestart.subscription._id));
  await assert.rejects(billing.restart(other, previous, { requestId: randomUUID() }), error => error.code === 'RENEWAL_PENDING');
  let replacement = await Subscription.findById(restarted.subscription._id);
  assert.notEqual(replacement.providerId, previous.providerId);
  assert.equal(replacement.paidCycles, 0);
  assert.equal(replacement.nextAmountCents, 15000);
  assert.equal((await Workspace.findById(previous.workspaceId)).paidUntil.toISOString(), previousUntil.toISOString());
  remotes.get(replacement.providerId).status = 'authorized';
  await billing.reconcile(replacement._id);
  assert.equal(String((await Workspace.findById(previous.workspaceId)).billingSubscriptionId), String(previous._id), 'Unpaid replacement cannot take over a space');
  await addPayment(replacement, { amount: 150, date: instant });
  await billing.reconcile(replacement._id);
  replacement = await Subscription.findById(replacement._id);
  assert.equal(replacement.nextAmountCents, 13000);
  assert.equal(replacement.payments[0].periodStart.toISOString(), previousUntil.toISOString(), 'Restart preserves the existing paid period');
  await billing.reconcile(previous._id);
  assert.equal((await Workspace.findById(previous.workspaceId)).paidUntil.toISOString(), replacement.paidUntil.toISOString(), 'Old mandate events cannot shorten replacement entitlement');
  assert.equal(await Subscription.countDocuments({ workspaceId: previous.workspaceId }), 2);

  const responseFor = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, set() { return this; }, json(value) { this.body = value; return this; } });
  const platformList = responseFor();
  await listPlatformWorkspaces({}, platformList, error => { throw error; });
  assert.equal(String(platformList.body.find(space => String(space._id) === String(previous.workspaceId)).billing._id), String(replacement._id), 'Platform administration follows the current mandate');
  let forbidden = responseFor();
  await deleteWorkspace({ params: { id: String(previous.workspaceId) }, user: owner }, forbidden, error => { throw error; });
  assert.equal(forbidden.statusCode, 403, 'Another owner cannot delete a workspace');
  for (const action of [deletePurchase, restartSubscription]) {
    forbidden = responseFor();
    await action({ params: { id: String(replacement._id) }, user: owner, body: restartInput }, forbidden, error => { throw error; });
    assert.equal(forbidden.statusCode, 404, 'Purchase operations enforce ownership');
  }

  const legacy = await Workspace.create({ name: 'Legacy unpaid', ownerId: other._id, members: [other._id], accessType: 'subscription', status: 'pending' });
  const listed = responseFor();
  await getWorkspaces({ user: other }, listed, error => { throw error; });
  assert.ok(!listed.body.some(space => String(space._id) === String(legacy._id)), 'Existing unpaid spaces disappear from normal navigation');
  assert.equal((await serializeSubscription(replacement)).current, true);

  // Deletion purges content even while cancellation is waiting on the provider.
  await mkdir(uploadDir, { recursive: true });
  await writeFile(testFile, 'irrecoverable workspace attachment');
  await Upload.collection.insertOne({ workspaceId: replacement.workspaceId, filename: path.basename(testFile) });
  const collections = ['stories', 'epics', 'sprints', 'sitemaps', 'attendances', 'invitations'];
  for (const name of collections) await mongoose.connection.collection(name).insertOne({ workspaceId: replacement.workspaceId });
  await Role.create({ workspaceId: replacement.workspaceId, name: 'custom-role', label: 'Custom' });
  const globalRole = await Role.create({ name: 'global-' + randomUUID(), label: 'Global' });
  failNextUpdate = true;
  const removal = await billing.removeWorkspace(replacement.workspaceId);
  assert.equal(removal.deleted, true);
  assert.equal(removal.pending, true);
  assert.equal((await Subscription.findById(replacement._id)).removedAt, undefined);
  assert.equal(await Workspace.findById(replacement.workspaceId), null, 'Content is permanently deleted without waiting for Mercado Pago');
  await assert.rejects(access(testFile), error => error.code === 'ENOENT');
  for (const name of [...collections, 'uploads', 'roles']) assert.equal(await mongoose.connection.collection(name).countDocuments({ workspaceId: replacement.workspaceId }), 0);
  assert.ok(await Role.findById(globalRole._id), 'Global roles and other workspaces are preserved');
  await billing.reconcile(replacement._id);
  assert.equal(await Workspace.findById(replacement.workspaceId), null);
  assert.ok((await Subscription.findById(replacement._id)).removedAt);
  await billing.reconcile(replacement._id);
  assert.equal(await Workspace.findById(replacement.workspaceId), null, 'Late payment events cannot recreate a deleted space');
  assert.equal((await Subscription.findById(replacement._id)).payments.length, 1);
  await assert.rejects(billing.restart(other, replacement, { requestId: randomUUID() }), error => error.code === 'RENEWAL_UNAVAILABLE');
  await processBillingWebhook({ topic: 'payment', resourceId: replacement.payments[0].paymentId }, billing, client);
  assert.equal(await Workspace.findById(replacement.workspaceId), null, 'Even a repeated approved payment cannot restore a deleted space');

  console.log('PASS billing: owner authorization, concurrent coupons, idempotent checkout/webhooks, verified payments, monthly tiers, annual periods, durable retries, refunds, trial pause/resume and cancellation.');
} finally {
  await unlink(testFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
