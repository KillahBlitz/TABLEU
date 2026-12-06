import { randomInt } from 'node:crypto';
import mongoose from 'mongoose';
import Coupon from '../models/Coupon.js';
import PlatformAudit from '../models/PlatformAudit.js';
import Subscription from '../models/Subscription.js';
import Workspace from '../models/Workspace.js';
import User from '../models/User.js';
import { getIO } from '../socket.js';
import { addMonths, BillingError, validateCouponInput } from '../services/billingPricing.js';
import { billingService, serializeCoupon } from '../services/billingService.js';
import { billingHandler } from './billingController.js';

const objectId = id => { if (!mongoose.isObjectIdOrHexString(id)) throw new BillingError('Identificador no válido.'); return id; };
const reasonFor = body => {
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500) throw new BillingError('Indica el motivo de la acción, hasta 500 caracteres.');
  return reason;
};
const audit = (req, action, targetType, targetId, reason, details) => PlatformAudit.create({ actorId: req.user._id, action, targetType, targetId, reason, details });
const disconnectWorkspace = id => {
  getIO()?.to(`workspace:${id}`).emit('workspace:changed');
  getIO()?.in(`workspace:${id}`).disconnectSockets(true);
};
const randomCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[randomInt(36)]).join('');
// Platform operations return administrative metadata only, never team membership
// or workspace settings. Creating a gift does not make its creator a member.
const platformWorkspace = workspace => ({
  _id: workspace._id, name: workspace.name, ownerId: workspace.ownerId,
  status: workspace.status, accessType: workspace.accessType,
  paidUntil: workspace.paidUntil, trialUntil: workspace.trialUntil,
  createdAt: workspace.createdAt, updatedAt: workspace.updatedAt
});

export const listCoupons = billingHandler(async (_req, res) => {
  const coupons = await Coupon.find({ deletedAt: null }).sort({ createdAt: -1 }).limit(1000);
  res.json(coupons.map(serializeCoupon));
});
export const createCoupon = billingHandler(async (req, res) => {
  const input = validateCouponInput(req.body);
  const coupon = await Coupon.create({ ...input, code: input.code || randomCode(), createdBy: req.user._id });
  await audit(req, 'coupon.create', 'coupon', coupon._id, 'Crear cupón', serializeCoupon(coupon));
  res.status(201).json(serializeCoupon(coupon));
});
export const updateCoupon = billingHandler(async (req, res) => {
  const coupon = await Coupon.findOne({ _id: objectId(req.params.id), deletedAt: null });
  if (!coupon) throw new BillingError('Cupón no encontrado.', 404);
  const update = validateCouponInput(req.body, coupon.toObject());
  if (update.code && update.code !== coupon.code && (coupon.usedBy.length || coupon.reservations.length)) {
    throw new BillingError('Un cupón con usos o compras pendientes conserva su código.', 409);
  }
  if (update.maxUses !== undefined && update.maxUses < coupon.usedBy.length + coupon.reservations.length) {
    throw new BillingError('Los usos máximos no pueden ser menores que los usados y reservados.', 409);
  }
  const filter = { _id: coupon._id, deletedAt: null };
  if (update.maxUses !== undefined) filter.$expr = { $lte: [{ $add: [{ $size: '$usedBy' }, { $size: '$reservations' }] }, update.maxUses] };
  if (update.code && update.code !== coupon.code) { filter.usedBy = { $size: 0 }; filter.reservations = { $size: 0 }; }
  const updated = await Coupon.findOneAndUpdate(filter, { $set: update }, { new: true, runValidators: true });
  if (!updated) throw new BillingError('El cupón recibió nuevos usos durante la edición. Actualiza e inténtalo de nuevo.', 409);
  await audit(req, 'coupon.update', 'coupon', coupon._id, 'Actualizar cupón', update);
  res.json(serializeCoupon(updated));
});
export const deleteCoupon = billingHandler(async (req, res) => {
  const coupon = await Coupon.findOneAndUpdate({ _id: objectId(req.params.id), deletedAt: null }, { $set: { active: false, deletedAt: new Date() } }, { new: true });
  if (!coupon) throw new BillingError('Cupón no encontrado.', 404);
  await audit(req, 'coupon.delete', 'coupon', coupon._id, 'Retirar cupón');
  res.json({ message: 'Cupón eliminado. Los descuentos ya contratados se conservan.' });
});
export const listPlatformWorkspaces = billingHandler(async (_req, res) => {
  const workspaces = await Workspace.find({ deleting: false }).select('name ownerId status accessType paidUntil trialUntil createdAt updatedAt billingSubscriptionId').populate('ownerId', 'name email').sort({ createdAt: -1 }).limit(1000).lean();
  const subscriptions = await Subscription.find({ _id: { $in: workspaces.map(item => item.billingSubscriptionId).filter(Boolean) } }).select('workspaceId plan status paidCycles paidUntil nextAmountCents resumeAt desiredStatus').lean();
  const byWorkspace = new Map(subscriptions.map(({ desiredStatus, ...item }) => [String(item.workspaceId), { ...item, cancellationPending: desiredStatus === 'canceled' && item.status !== 'cancelled' }]));
  res.json(workspaces.map(workspace => ({ ...platformWorkspace(workspace), billing: byWorkspace.get(String(workspace._id)) || null })));
});
export const createFreeWorkspace = billingHandler(async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 80) throw new BillingError('El nombre debe tener entre 1 y 80 caracteres.');
  const reason = reasonFor(req.body);
  let owner = req.user;
  if (req.body.ownerEmail) {
    if (typeof req.body.ownerEmail !== 'string') throw new BillingError('Correo no válido.');
    owner = await User.findOne({ email: req.body.ownerEmail.trim().toLowerCase(), disabled: { $ne: true } });
    if (!owner) throw new BillingError('La cuenta del propietario debe existir antes de asignarle el espacio.', 404);
  }
  const workspace = await Workspace.create({ name, ownerId: owner._id, createdBy: req.user._id,
    members: [owner._id], admins: [], status: 'active', accessType: 'free' });
  if (!['owner', 'superAdmin'].includes(owner.role)) await User.updateOne({ _id: owner._id }, { $set: { role: 'owner' } });
  await audit(req, 'workspace.createFree', 'workspace', workspace._id, reason, { ownerId: owner._id });
  res.status(201).json(platformWorkspace(workspace));
});
export const manageWorkspace = billingHandler(async (req, res) => {
  const workspace = await Workspace.findOne({ _id: objectId(req.params.id), deleting: false });
  if (!workspace) throw new BillingError('Espacio no encontrado.', 404);
  const reason = reasonFor(req.body), action = req.body.action;
  if (!['suspend', 'reactivate', 'close', 'grantTrial', 'makeFree', 'cancelRenewal', 'delete'].includes(action)) throw new BillingError('Acción no válida.');
  const subscription = workspace.billingSubscriptionId
    ? await Subscription.findOne({ _id: workspace.billingSubscriptionId, workspaceId: workspace._id }) : null;
  const billing = billingService();
  if (action === 'delete') {
    const result = await billing.removeWorkspace(workspace._id);
    await audit(req, 'workspace.delete', 'workspace', workspace._id, reason, { billingPending: Boolean(result.pending) });
    return res.status(result.pending ? 202 : 200).json({ ...result, billingPending: Boolean(result.pending) });
  }
  if (action === 'cancelRenewal') {
    if (!subscription) throw new BillingError('Este espacio no tiene una suscripción.', 409);
    const result = await billing.cancelRenewal(subscription._id);
    await audit(req, 'workspace.cancelRenewal', 'workspace', workspace._id, reason, { billingPending: Boolean(result.pending) });
    return res.status(result.pending ? 202 : 200).json({ ...platformWorkspace(workspace), billingPending: Boolean(result.pending),
      message: result.pending ? 'Cancelación solicitada. El periodo pagado se conserva.' : 'Renovación cancelada. El periodo pagado se conserva.' });
  }
  if (action === 'suspend' || action === 'close') {
    // Administrative access removal must not depend on the payment provider being online.
    workspace.status = action === 'close' ? 'closed' : 'suspended';
    await workspace.save();
    disconnectWorkspace(workspace._id);
    let billingPending = false;
    if (subscription && subscription.status !== 'cancelled') {
      const desiredStatus = action === 'close' || subscription.status === 'pending' ? 'canceled' : 'paused';
      // Incrementing the version fences out a worker that loaded older billing intent.
      await Subscription.updateOne({ _id: subscription._id }, {
        $set: { desiredStatus, nextReconcileAt: new Date() }, $unset: { resumeAt: 1 }, $inc: { __v: 1 }
      });
      try { await billing.setStatus(subscription._id, desiredStatus); }
      catch { billingPending = true; }
    }
    await audit(req, 'workspace.' + action, 'workspace', workspace._id, reason, { status: workspace.status, billingPending });
    return res.json({ ...platformWorkspace(workspace), billingPending,
      ...(billingPending ? { message: 'El acceso ya está bloqueado. El cambio de cobros está pendiente de confirmación y se reintentará automáticamente.' } : {}) });
  }
  if (action === 'grantTrial') {
    if (!Number.isInteger(req.body.months) || req.body.months < 1 || req.body.months > 24) throw new BillingError('Regala de 1 a 24 meses por operación.');
    if (workspace.accessType === 'free') throw new BillingError('Este espacio ya es gratuito.');
    const base = new Date(Math.max(Date.now(), workspace.paidUntil?.getTime() || 0, workspace.trialUntil?.getTime() || 0));
    const until = addMonths(base, req.body.months);
    if (subscription && subscription.status !== 'cancelled') await billing.setStatus(subscription._id, 'paused', until);
    workspace.trialUntil = until;
    workspace.status = 'active';
  } else if (action === 'makeFree') {
    if (subscription && subscription.status !== 'cancelled') await billing.setStatus(subscription._id, 'canceled');
    workspace.status = 'active';
    workspace.accessType = 'free';
  } else {
    if (subscription && (subscription.status === 'paused' || subscription.desiredStatus === 'paused') && subscription.status !== 'review' && !(workspace.trialUntil > new Date()) && subscription.lastError == null) {
      await billing.setStatus(subscription._id, 'authorized');
    }
    workspace.status = 'active';
  }
  await workspace.save();
  disconnectWorkspace(workspace._id);
  await audit(req, 'workspace.' + action, 'workspace', workspace._id, reason, { status: workspace.status, accessType: workspace.accessType, trialUntil: workspace.trialUntil });
  res.json(platformWorkspace(workspace));
});
export const getAudit = billingHandler(async (_req, res) => {
  res.json(await PlatformAudit.find().populate('actorId', 'name email').sort({ createdAt: -1 }).limit(200));
});
