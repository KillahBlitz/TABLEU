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
      if (error instanceof BillingError) return res.status(error.status).json({ message: error.message, code: error.code });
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
export const checkout = billingHandler(async (req, res) => res.status(201).json(await billingService().checkout(req.user, req.body)));
export const listSubscriptions = billingHandler(async (req, res) => {
  const subscriptions = await Subscription.find({ ownerId: req.user._id }).sort({ createdAt: -1 }).limit(200);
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
export const webhook = billingHandler(async (req, res) => {
  const config = paymentConfiguration();
  if (!config.available) return res.status(503).json({ message: 'Pagos no disponibles.' });
  const dataId = req.query['data.id'];
  if (!validateWebhookSignature({ signature: req.get('x-signature'), requestId: req.get('x-request-id'), dataId, secret: config.webhookSecret }) ||
      String(req.body?.data?.id) !== dataId) return res.status(401).json({ message: 'Firma no válida.' });
  const topic = req.body.type;
  if (!['payment', 'subscription_preapproval', 'subscription_authorized_payment'].includes(topic)) return res.sendStatus(200);
  if (typeof req.body.live_mode === 'boolean' && req.body.live_mode !== (config.environment === 'production')) {
    return res.status(400).json({ message: 'Entorno no válido.' });
  }
  const eventKey = createHash('sha256').update(`${topic}:${dataId}:${req.get('x-request-id')}`).digest('hex');
  await BillingWebhook.updateOne({ eventKey }, { $setOnInsert: { eventKey, topic, resourceId: dataId, state: 'pending', nextAttemptAt: new Date() } }, { upsert: true });
  res.sendStatus(200);
});
