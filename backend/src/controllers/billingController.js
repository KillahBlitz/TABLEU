import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import Subscription from '../models/Subscription.js';
import BillingWebhook from '../models/BillingWebhook.js';
import { billingService, serializeSubscription } from '../services/billingService.js';
import { BillingError } from '../services/billingPricing.js';
import { paymentConfiguration, validateWebhookSignature } from '../services/mercadoPago.js';

export function billingHandler(handler) {
  return async (req, res, next) => {
    try { await handler(req, res); }
    catch (error) {
      if (error instanceof BillingError) {
        const technical = /^(PROVIDER_|PAYMENT_|INVOICE_|PRICE_|STATUS_|PAYMENTS_UNAVAILABLE|INVALID_PAYER_EMAIL|CHECKOUT_CONFIRMING|DUPLICATE_PROVIDER_SUBSCRIPTION|COUPON_PAYMENT_REVIEW)/.test(error.code || '');
        const message = technical
          ? 'Ocurrió un problema al confirmar tu pago. Si ya se descontó, no vuelvas a pagar. Consulta su estado en unos minutos.'
          : error.message;
        return res.status(error.status).json({ message, code: error.code });
      }
      if (error.code === 11000) return res.status(409).json({ message: 'La operación ya existe; actualiza e inténtalo de nuevo.' });
      next(error);
    }
  };
}
export const getCatalog = (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ currency: 'MXN', available: paymentConfiguration().available, plans: [
    { id: 'monthly', name: 'Mensual', amounts: [150, 130, 110, 100], frequency: 1, frequencyType: 'months' },
    { id: 'annual', name: 'Anual', amount: 1200, frequency: 12, frequencyType: 'months' }
  ] });
};
export const quote = billingHandler(async (req, res) => res.json(await billingService().quote(req.body.plan, req.body.couponCode)));
export const checkout = billingHandler(async (req, res) => {
  try { res.status(201).json(await billingService().checkout(req.user, req.body)); }
  catch (error) { console.warn('TABLEU checkout:', error instanceof BillingError ? error.code : error.name); throw error; }
});
export const listSubscriptions = billingHandler(async (req, res) => {
  const subscriptions = await Subscription.find({ ownerId: req.user._id, removedAt: null }).sort({ createdAt: -1 }).limit(200);
  res.set('Cache-Control', 'no-store').json(await Promise.all(subscriptions.map(serializeSubscription)));
});
const ownedSubscription = async req => {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) throw new BillingError('Suscripción no válida.', 400);
  const subscription = await Subscription.findOne({ _id: req.params.id, ownerId: req.user._id });
  if (!subscription) throw new BillingError('No se encontró la suscripción.', 404);
  return subscription;
};
export const getSubscription = billingHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ subscription: await serializeSubscription(await ownedSubscription(req)) });
});
export const cancelSubscription = billingHandler(async (req, res) => {
  const existing = await ownedSubscription(req);
  const subscription = await billingService().setStatus(existing._id, 'canceled');
  res.json({ subscription: await serializeSubscription(subscription) });
});
export const reviewSubscription = billingHandler(async (req, res) => {
  const existing = await ownedSubscription(req);
  const subscription = await billingService().reconcile(existing._id);
  res.json({ subscription: await serializeSubscription(subscription) });
});
export const retryCheckout = billingHandler(async (req, res) => {
  const existing = await ownedSubscription(req);
  if (existing.removalRequestedAt) throw new BillingError('La compra ya no admite otro intento de pago.', 409);
  if (existing.paidCycles) return res.json({ subscription: await serializeSubscription(existing) });
  res.json(await billingService().checkout(req.user, { name: existing.workspaceName, plan: existing.plan,
    requestId: existing.requestId, couponCode: existing.coupon?.code }));
});
export const restartSubscription = billingHandler(async (req, res) => {
  res.status(201).json(await billingService().restart(req.user, await ownedSubscription(req), req.body));
});
export const deletePurchase = billingHandler(async (req, res) => {
  const existing = await ownedSubscription(req);
  const subscription = await billingService().remove(existing._id, 'purchase');
  res.status(subscription.removedAt ? 200 : 202).json({ pending: !subscription.removedAt,
    message: subscription.removedAt ? 'Compra descartada.' : 'La cancelación está pendiente de confirmación. Se seguirá comprobando automáticamente.' });
});
export const webhook = billingHandler(async (req, res) => {
  const config = paymentConfiguration();
  if (!config.available) return res.status(503).json({ message: 'Pagos no disponibles.' });
  const dataId = req.query['data.id'];
  if (!validateWebhookSignature({ signature: req.get('x-signature'), requestId: req.get('x-request-id'), dataId, secret: config.webhookSecret }) ||
      String(req.body?.data?.id) !== dataId) return res.status(401).json({ message: 'Firma no válida.' });
  const topic = req.body.type;
  if (!['payment', 'subscription_preapproval', 'subscription_authorized_payment'].includes(topic)) return res.sendStatus(200);
  // A signed test-account event can have live_mode=true. Queue it for full
  // provider verification; receiving an event never grants paid access itself.
  if (config.environment === 'production' && req.body.live_mode === false) {
    return res.status(400).json({ message: 'Entorno no válido.' });
  }
  const eventKey = createHash('sha256').update(`${topic}:${dataId}:${req.get('x-request-id')}`).digest('hex');
  await BillingWebhook.updateOne({ eventKey }, { $setOnInsert: { eventKey, topic, resourceId: dataId, state: 'pending', nextAttemptAt: new Date() } }, { upsert: true });
  res.sendStatus(200);
});
