import express from 'express';
import { protect } from '../middlewares/authMiddleware.js';
import { getCatalog, quote, checkout, listSubscriptions, getSubscription, cancelSubscription, webhook } from '../controllers/billingController.js';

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
export default router;
