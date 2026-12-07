import { Router } from 'express';
import protectRoute from '../middleware/auth.middleware.js';
import {
  getCurrentSubscription,
  getSubscriptionPlansForOrg,
  createCheckoutOrder,
  verifyCheckoutOrder,
  submitDirectUpiPayment,
  getPublicPlansForPaymentToken,
  createPublicCheckoutOrder,
  verifyPublicCheckoutOrder,
  submitPublicDirectUpiPayment,
  handleRazorpayWebhook
} from '../controllers/subscription.controller.js';

const router = Router();

// Pre-auth direct payment flow (scoped by short-lived paymentSessionToken from 403 login lock)
router.post('/public/plans', getPublicPlansForPaymentToken);
router.post('/public/checkout/create-order', createPublicCheckoutOrder);
router.post('/public/checkout/verify', verifyPublicCheckoutOrder);
router.post('/public/direct-upi', submitPublicDirectUpiPayment);
router.post('/webhook/razorpay', handleRazorpayWebhook);

// Authenticated tenant subscription endpoints
router.use(protectRoute);
router.get('/current', getCurrentSubscription);
router.get('/plans', getSubscriptionPlansForOrg);
router.post('/checkout/create-order', createCheckoutOrder);
router.post('/checkout/verify', verifyCheckoutOrder);
router.post('/direct-upi', submitDirectUpiPayment);

export default router;
