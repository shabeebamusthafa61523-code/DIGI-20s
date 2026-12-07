import { Router } from 'express';
import protectRoute, { requireSuperAdmin } from '../middleware/auth.middleware.js';
import {
  getPlatformPlans,
  listOrganizations,
  createOrganization,
  upsertOrganizationSubscription,
  quickExtendOrganizationSubscription,
  editOrganizationSubscriptionValidity,
  updateOrganizationStatus,
  getOrganizationHistory,
  getOrganizationUsers,
  listPlatformPayments,
  reviewPlatformPayment
} from '../controllers/platform.controller.js';

const router = Router();

router.use(protectRoute, requireSuperAdmin);

router.get('/plans', getPlatformPlans);
router.get('/organizations', listOrganizations);
router.post('/organizations', createOrganization);
router.post('/organizations/:id/subscription', upsertOrganizationSubscription);
router.patch('/organizations/:id/subscription/extend', quickExtendOrganizationSubscription);
router.patch('/organizations/:id/subscription/validity', editOrganizationSubscriptionValidity);
router.patch('/organizations/:id/status', updateOrganizationStatus);
router.get('/organizations/:id/history', getOrganizationHistory);
router.get('/organizations/:id/users', getOrganizationUsers);
router.get('/payments', listPlatformPayments);
router.patch('/payments/:transactionId/review', reviewPlatformPayment);

export default router;
