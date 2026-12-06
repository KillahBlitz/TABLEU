import express from 'express';
import { protect } from '../middlewares/authMiddleware.js';
import { requireSuperAdmin } from '../middlewares/roleMiddleware.js';
import { listCoupons, createCoupon, updateCoupon, deleteCoupon, listPlatformWorkspaces, createFreeWorkspace, manageWorkspace, getAudit } from '../controllers/platformController.js';

const router = express.Router();
router.use(protect, requireSuperAdmin);
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/coupons', listCoupons);
router.post('/coupons', createCoupon);
router.patch('/coupons/:id', updateCoupon);
router.delete('/coupons/:id', deleteCoupon);
router.get('/workspaces', listPlatformWorkspaces);
router.post('/workspaces', createFreeWorkspace);
router.patch('/workspaces/:id', manageWorkspace);
router.get('/audit', getAudit);
export default router;
