import crypto from 'crypto';
import User from '../models/user.model.js';
import Organization from '../models/master/Organization.model.js';
import PaymentTransaction from '../models/master/PaymentTransaction.model.js';
import { getDirectPaymentBankInfo } from '../config/subscriptionPlans.js';
import {
  getOrganizationSubscriptionState,
  getCompanyUsageCounts,
  isHrOrAdminUser,
  getAssignedPlansForOrganization
} from '../services/subscription.service.js';
import {
  verifyPreAuthPaymentToken,
  createDirectCheckoutOrder,
  verifyDirectCheckoutPayment,
  submitDirectUpiOrBankTransfer
} from '../services/payment.service.js';

const resolveUserHrAdminFlag = async (req) => {
  if (req.user?.isSuperAdmin) return true;
  let userObj = null;
  const userId = req.user?.id || req.user?._id;
  if (userId) {
    try {
      userObj = await User.findById(userId)
        .populate('departmentId', 'name')
        .populate('designationId', 'name')
        .lean();
    } catch {}
  }
  const merged = {
    ...(req.user || {}),
    ...(userObj || {}),
    department: userObj?.departmentId?.name || userObj?.department || req.user?.department || '',
    designation: userObj?.designationId?.name || userObj?.designation || req.user?.designation || ''
  };
  return isHrOrAdminUser(merged);
};

export const getCurrentSubscription = async (req, res) => {
  try {
    if (req.user?.isSuperAdmin && !req.user?.organizationId) {
      return res.json({
        success: true,
        data: {
          isSuperAdmin: true,
          isHrOrAdmin: false,
          organization: null,
          subscription: null,
          warning: null,
          usage: null
        }
      });
    }

    const organizationId = req.user?.organizationId;
    const subState = await getOrganizationSubscriptionState(organizationId, { bypassCache: false });
    const usage = await getCompanyUsageCounts(req.user?.tenantDb || subState.organization?.dbName);
    const hrAdmin = await resolveUserHrAdminFlag(req);

    let pendingPayments = [];
    if (hrAdmin && organizationId) {
      pendingPayments = await PaymentTransaction.find({
        organizationId,
        status: 'pending_verification'
      })
        .sort({ createdAt: -1 })
        .limit(5);
    }

    const org = subState.organization;
    const sub = subState.subscription;

    return res.json({
      success: true,
      data: {
        isSuperAdmin: false,
        isHrOrAdmin: hrAdmin,
        organization: org
          ? {
              id: org._id,
              name: org.name,
              slug: org.slug,
              status: org.status,
              setupFeePaid: Boolean(org.setupFeePaid),
              setupFeePaidAmount: org.setupFeePaidAmount || 0
            }
          : null,
        subscription: sub
          ? {
              id: sub._id,
              planCode: sub.planCode,
              planName: sub.planName,
              billingCycle: sub.billingCycle,
              amount: sub.amount,
              setupFee: sub.setupFee,
              currency: sub.currency || 'INR',
              paymentMethod: sub.paymentMethod,
              paymentReference: sub.paymentReference,
              paidAt: sub.paidAt,
              status: sub.status,
              startDate: sub.startDate,
              endDate: sub.endDate,
              daysRemaining: subState.daysRemaining,
              maxUsers: sub.maxUsers,
              maxActiveClients: sub.maxActiveClients
            }
          : null,
        usage: {
          staffCount: usage.staffCount,
          activeClientCount: usage.activeClientCount,
          maxUsers: sub?.maxUsers ?? null,
          maxActiveClients: sub?.maxActiveClients ?? null
        },
        // Strict rule: 4-day expiry warning is ONLY delivered to HR & Admin users
        warning: hrAdmin ? subState.warning : null,
        directPayment: hrAdmin ? getDirectPaymentBankInfo() : null,
        pendingPayments
      }
    });
  } catch (error) {
    console.error('getCurrentSubscription Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getSubscriptionPlansForOrg = async (req, res) => {
  try {
    const organizationId = req.user?.organizationId;
    const organization = organizationId ? await Organization.findById(organizationId) : null;
    const plans = organization ? await getAssignedPlansForOrganization(organization) : [];

    return res.json({
      success: true,
      data: {
        plans,
        noPlanAssigned: plans.length === 0,
        setupFeePaid: Boolean(organization?.setupFeePaid),
        directPayment: getDirectPaymentBankInfo()
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const createCheckoutOrder = async (req, res) => {
  try {
    const hrAdmin = await resolveUserHrAdminFlag(req);
    if (!hrAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only HR & Admin users can initiate direct subscription payments.'
      });
    }

    const { planCode, billingCycle } = req.body || {};
    const result = await createDirectCheckoutOrder({
      organizationId: req.user.organizationId,
      planCode,
      billingCycle,
      payer: {
        userId: req.user.id,
        email: req.user.email,
        name: req.user.name
      }
    });

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const verifyCheckoutOrder = async (req, res) => {
  try {
    const hrAdmin = await resolveUserHrAdminFlag(req);
    if (!hrAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only HR & Admin users can verify subscription payments.'
      });
    }

    const { orderId, paymentId, signature, sandboxConfirm = false } = req.body || {};
    if (!orderId) {
      return res.status(400).json({ success: false, message: 'orderId is required.' });
    }

    const result = await verifyDirectCheckoutPayment({
      organizationId: req.user.organizationId,
      orderId,
      paymentId,
      signature,
      sandboxConfirm: Boolean(sandboxConfirm),
      payer: {
        id: req.user.id,
        email: req.user.email,
        name: req.user.name
      }
    });

    return res.json({
      success: true,
      message: 'Payment verified and subscription activated immediately.',
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const submitDirectUpiPayment = async (req, res) => {
  try {
    const hrAdmin = await resolveUserHrAdminFlag(req);
    if (!hrAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only HR & Admin users can submit direct UPI/Bank payment references.'
      });
    }

    const { planCode, billingCycle, utrReference, upiAppOrBank, notes } = req.body || {};
    const result = await submitDirectUpiOrBankTransfer({
      organizationId: req.user.organizationId,
      planCode,
      billingCycle,
      utrReference,
      upiAppOrBank,
      notes,
      payer: {
        userId: req.user.id,
        email: req.user.email,
        name: req.user.name
      }
    });

    return res.status(201).json({
      success: true,
      message: 'Direct payment reference submitted. KOD BRAND will verify & activate shortly.',
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

/**
 * Pre-auth (expired/unsubscribed login lockout) Direct Payment endpoints
 * Authorized exclusively via short-lived paymentSessionToken for company HR & Admin users.
 */
export const getPublicPlansForPaymentToken = async (req, res) => {
  try {
    const { paymentSessionToken } = req.body || {};
    if (!paymentSessionToken) {
      return res.status(401).json({ success: false, message: 'paymentSessionToken is required.' });
    }
    const decoded = verifyPreAuthPaymentToken(paymentSessionToken);
    const organization = await Organization.findById(decoded.organizationId);
    if (!organization) {
      return res.status(404).json({ success: false, message: 'Organization not found.' });
    }

    const plans = await getAssignedPlansForOrganization(organization);

    return res.json({
      success: true,
      data: {
        organization: {
          id: organization._id,
          name: organization.name,
          setupFeePaid: Boolean(organization.setupFeePaid)
        },
        plans,
        noPlanAssigned: plans.length === 0,
        directPayment: getDirectPaymentBankInfo()
      }
    });
  } catch (error) {
    return res.status(error.statusCode || 401).json({ success: false, message: error.message });
  }
};

export const createPublicCheckoutOrder = async (req, res) => {
  try {
    const { paymentSessionToken, planCode, billingCycle } = req.body || {};
    if (!paymentSessionToken) {
      return res.status(401).json({ success: false, message: 'paymentSessionToken is required.' });
    }
    const decoded = verifyPreAuthPaymentToken(paymentSessionToken);
    const organization = await Organization.findById(decoded.organizationId);
    if (!organization) {
      return res.status(404).json({ success: false, message: 'Organization not found.' });
    }

    const result = await createDirectCheckoutOrder({
      organizationId: organization._id,
      planCode,
      billingCycle,
      payer: {
        userId: decoded.userId,
        email: decoded.email,
        name: decoded.name
      }
    });

    return res.status(201).json({ success: true, data: result });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const verifyPublicCheckoutOrder = async (req, res) => {
  try {
    const { paymentSessionToken, orderId, paymentId, signature, sandboxConfirm = false } = req.body || {};
    if (!paymentSessionToken) {
      return res.status(401).json({ success: false, message: 'paymentSessionToken is required.' });
    }
    const decoded = verifyPreAuthPaymentToken(paymentSessionToken);
    const result = await verifyDirectCheckoutPayment({
      organizationId: decoded.organizationId,
      orderId,
      paymentId,
      signature,
      sandboxConfirm: Boolean(sandboxConfirm),
      payer: {
        id: decoded.userId,
        email: decoded.email,
        name: decoded.name
      }
    });

    return res.json({
      success: true,
      message: 'Payment verified and subscription activated! You can sign in now.',
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const submitPublicDirectUpiPayment = async (req, res) => {
  try {
    const { paymentSessionToken, planCode, billingCycle, utrReference, upiAppOrBank, notes } = req.body || {};
    if (!paymentSessionToken) {
      return res.status(401).json({ success: false, message: 'paymentSessionToken is required.' });
    }
    const decoded = verifyPreAuthPaymentToken(paymentSessionToken);
    const organization = await Organization.findById(decoded.organizationId);
    if (!organization) {
      return res.status(404).json({ success: false, message: 'Organization not found.' });
    }

    const result = await submitDirectUpiOrBankTransfer({
      organizationId: organization._id,
      planCode,
      billingCycle,
      utrReference,
      upiAppOrBank,
      notes,
      payer: {
        userId: decoded.userId,
        email: decoded.email,
        name: decoded.name
      }
    });

    return res.status(201).json({
      success: true,
      message: 'Direct UPI/Bank UTR submitted! KOD BRAND will verify & activate your workspace shortly.',
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const handleRazorpayWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signatureHeader = req.headers['x-razorpay-signature'];
    if (webhookSecret && signatureHeader) {
      const payloadStr = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      const expected = crypto.createHmac('sha256', webhookSecret).update(payloadStr).digest('hex');
      if (expected !== signatureHeader) {
        return res.status(400).json({ success: false, message: 'Invalid webhook signature.' });
      }
    }

    const event = req.body?.event;
    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = req.body?.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id;
      const paymentId = paymentEntity?.id;
      if (orderId) {
        const txn = await PaymentTransaction.findOne({ orderId });
        if (txn && txn.status !== 'paid') {
          await verifyDirectCheckoutPayment({
            organizationId: txn.organizationId,
            orderId,
            paymentId,
            signature: 'webhook_verified',
            sandboxConfirm: true
          });
        }
      }
    }

    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
