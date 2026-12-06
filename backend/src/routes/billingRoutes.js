import express from 'express';
import { protect } from '../middlewares/authMiddleware.js';
import { getCatalog, quote, checkout, listSubscriptions, getSubscription, cancelSubscription, reviewSubscription, retryCheckout, restartSubscription, deletePurchase, webhook } from '../controllers/billingController.js';
import { rateLimit } from '../middlewares/requestSecurity.js';

const router = express.Router();
router.get('/catalog', getCatalog);
router.post('/webhook', webhook);
router.use(protect);
router.use((req, res, next) => ['owner', 'superAdmin'].includes(req.user.role)
  ? next() : res.status(403).json({ message: 'Esta sección requiere una cuenta Owner.', code: 'OWNER_REQUIRED' }));
router.post('/quote', quote);
router.post('/checkout', checkout);
router.get('/subscriptions', listSubscriptions);
router.get('/subscriptions/:id', getSubscription);
router.post('/subscriptions/:id/cancel', cancelSubscription);
router.post('/subscriptions/:id/review', rateLimit('billing-review', 20, 60000, req => String(req.user._id)), reviewSubscription);
router.post('/subscriptions/:id/retry', retryCheckout);
router.post('/subscriptions/:id/restart', restartSubscription);
router.delete('/subscriptions/:id', deletePurchase);
export default router;
