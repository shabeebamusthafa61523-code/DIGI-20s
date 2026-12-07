import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import Organization from '../models/master/Organization.model.js';
import PaymentTransaction from '../models/master/PaymentTransaction.model.js';
import SubscriptionHistory from '../models/master/SubscriptionHistory.model.js';
import { getDirectPaymentBankInfo } from '../config/subscriptionPlans.js';
import {
  calculatePlanQuote,
  activateOrRenewSubscription,
  getAssignedPlansForOrganization
} from './subscription.service.js';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey_12345';

/**
 * Issue a short-lived signed token allowing an expired/unsubscribed HR or Admin user
 * to initiate a direct subscription payment from the Login lockout screen.
 */
export const issuePreAuthPaymentToken = ({ userId, email, name, organizationId, role, role_id }) => {
  return jwt.sign(
    {
      purpose: 'org_direct_payment',
      userId: String(userId),
      email,
      name,
      organizationId: String(organizationId),
      role,
      role_id: String(role_id || '')
    },
    JWT_SECRET,
    { expiresIn: '30m' }
  );
};

export const verifyPreAuthPaymentToken = (token) => {
  const decoded = jwt.verify(token, JWT_SECRET);
  if (!decoded || decoded.purpose !== 'org_direct_payment' || !decoded.organizationId) {
    const err = new Error('Invalid or expired payment session token.');
    err.statusCode = 401;
    throw err;
  }
  return decoded;
};

const resolveAuthorizedOrgQuote = async (organization, { planCode, billingCycle }) => {
  const assignedPlans = await getAssignedPlansForOrganization(organization);
  if (!assignedPlans || assignedPlans.length === 0) {
    const err = new Error(
      'No subscription plan has been set for your organization yet. Please contact KOD BRAND\n' +
      'mail: kodbrandsolution@gmail.com\n' +
      'ph no: +91 967 800 7291'
    );
    err.statusCode = 403;
    throw err;
  }

  const assignedPlan = assignedPlans[0];
  if (planCode && String(planCode).toLowerCase().trim() !== assignedPlan.code) {
    const err = new Error(
      `Only your organization's assigned plan (${assignedPlan.name}) is available for direct payment. Contact KOD BRAND to change plans.`
    );
    err.statusCode = 403;
    throw err;
  }

  const effectiveCycle = billingCycle || assignedPlan.assignedBillingCycle || 'monthly';
  if (assignedPlan.code === 'custom') {
    return calculatePlanQuote(organization, {
      planCode: 'custom',
      billingCycle: effectiveCycle,
      customAmount: assignedPlan.pricing?.[effectiveCycle] ?? assignedPlan.pricing?.monthly ?? 0,
      customSetupFee: 0,
      customMaxUsers: assignedPlan.maxUsers,
      customMaxActiveClients: assignedPlan.maxActiveClients
    });
  }

  return calculatePlanQuote(organization, {
    planCode: assignedPlan.code,
    billingCycle: effectiveCycle
  });
};

/**
 * Create a Razorpay checkout order (real API when configured, test sandbox fallback otherwise)
 * + UPI deep link payload for Option C (Direct Checkout + Direct UPI/Bank Transfer).
 */
export const createDirectCheckoutOrder = async ({
  organizationId,
  planCode,
  billingCycle,
  payer = {}
}) => {
  const organization = await Organization.findById(organizationId);
  if (!organization) {
    const err = new Error('Organization not found.');
    err.statusCode = 404;
    throw err;
  }

  const quote = await resolveAuthorizedOrgQuote(organization, { planCode, billingCycle });
  const bankInfo = getDirectPaymentBankInfo();
  const amountPaise = Math.round(quote.totalAmount * 100);
  const receipt = `sub_${organization.slug.slice(0, 12)}_${Date.now().toString(36)}`;

  let orderId = '';
  let gateway = 'razorpay_test';

  if (bankInfo.razorpayEnabled) {
    const authHeader = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt,
        notes: {
          organizationId: String(organization._id),
          organizationName: organization.name,
          planCode: quote.planCode,
          billingCycle: quote.billingCycle
        }
      })
    });

    const rzpBody = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || !rzpBody.id) {
      const err = new Error(rzpBody?.error?.description || 'Failed to initialize Razorpay payment order.');
      err.statusCode = 502;
      throw err;
    }
    orderId = rzpBody.id;
    gateway = 'razorpay';
  } else {
    orderId = `order_test_${crypto.randomBytes(6).toString('hex')}`;
    gateway = 'razorpay_test';
  }

  const transaction = await PaymentTransaction.create({
    organizationId: organization._id,
    gateway,
    paymentMethod: gateway === 'razorpay' ? 'Razorpay Checkout' : 'Razorpay Sandbox',
    planCode: quote.planCode,
    planName: quote.planName,
    billingCycle: quote.billingCycle,
    planAmount: quote.amount,
    setupFee: quote.setupFee,
    totalAmount: quote.totalAmount,
    currency: 'INR',
    status: 'created',
    orderId,
    payerName: payer.name || '',
    payerEmail: payer.email || '',
    payerUserId: payer.userId || null,
    notes: `Checkout order initialized (${quote.planName} / ${quote.billingCycle})`
  });

  const upiUri =
    `upi://pay?pa=${encodeURIComponent(bankInfo.upiId)}` +
    `&pn=${encodeURIComponent(bankInfo.upiName)}` +
    `&am=${encodeURIComponent(String(quote.totalAmount))}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent(`CRM ${quote.planName} (${organization.slug})`)}`;

  return {
    transaction,
    quote,
    checkout: {
      mode: gateway,
      keyId: bankInfo.razorpayKeyId,
      orderId,
      amountPaise,
      totalAmount: quote.totalAmount,
      currency: 'INR',
      companyName: 'KOD BRAND',
      description: `${organization.name} — ${quote.planName} (${quote.billingCycle})`,
      prefill: {
        name: payer.name || organization.name,
        email: payer.email || organization.primaryEmail || ''
      }
    },
    upiDetails: {
      ...bankInfo,
      upiUri,
      totalAmount: quote.totalAmount
    }
  };
};

/**
 * Verify a Razorpay checkout completion (or sandbox test payment) and immediately activate/renew subscription.
 */
export const verifyDirectCheckoutPayment = async ({
  organizationId,
  orderId,
  paymentId,
  signature,
  sandboxConfirm = false,
  payer = {}
}) => {
  const txn = await PaymentTransaction.findOne({ organizationId, orderId });
  if (!txn) {
    const err = new Error('Payment order not found for this organization.');
    err.statusCode = 404;
    throw err;
  }

  if (txn.status === 'paid' && txn.subscriptionId) {
    return { transaction: txn, alreadyProcessed: true };
  }

  const bankInfo = getDirectPaymentBankInfo();
  let finalPaymentId = paymentId;

  if (txn.gateway === 'razorpay' && bankInfo.razorpayEnabled) {
    if (!paymentId || !signature) {
      const err = new Error('Missing Razorpay payment_id or signature.');
      err.statusCode = 400;
      throw err;
    }
    const expectedSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    if (expectedSig !== signature) {
      txn.status = 'failed';
      txn.notes = 'Signature verification failed';
      await txn.save();
      const err = new Error('Payment signature verification failed.');
      err.statusCode = 400;
      throw err;
    }
  } else {
    // Sandbox / test mode verification
    if (!sandboxConfirm && !paymentId) {
      const err = new Error('Sandbox payment confirmation required.');
      err.statusCode = 400;
      throw err;
    }
    finalPaymentId = paymentId || `pay_test_${crypto.randomBytes(6).toString('hex')}`;
  }

  const now = new Date();
  const { organization, subscription } = await activateOrRenewSubscription({
    organizationId: txn.organizationId,
    planCode: txn.planCode,
    billingCycle: txn.billingCycle,
    amount: txn.planAmount,
    setupFee: txn.setupFee,
    paymentMethod: txn.gateway === 'razorpay' ? 'Razorpay' : 'Razorpay (Test)',
    paymentReference: finalPaymentId,
    paymentOrderId: txn.orderId,
    paymentId: finalPaymentId,
    paidAt: now,
    notes: `Direct online payment verified (${txn.orderId})`,
    actor: payer,
    actionOverride: 'payment_captured'
  });

  txn.status = 'paid';
  txn.paymentId = finalPaymentId;
  txn.signature = signature || 'sandbox_verified';
  txn.subscriptionId = subscription._id;
  txn.verifiedAt = now;
  txn.paidAt = now;
  await txn.save();

  return { transaction: txn, organization, subscription, alreadyProcessed: false };
};

/**
 * Submit a Direct UPI / Bank Transfer UTR reference (Option C manual verification lane).
 */
export const submitDirectUpiOrBankTransfer = async ({
  organizationId,
  planCode,
  billingCycle = 'monthly',
  utrReference,
  upiAppOrBank = 'UPI / Bank Transfer',
  notes = '',
  payer = {}
}) => {
  const cleanUtr = String(utrReference || '').trim();
  if (!cleanUtr || cleanUtr.length < 6) {
    const err = new Error('Please provide a valid UTR / Transaction Reference ID (minimum 6 characters).');
    err.statusCode = 400;
    throw err;
  }

  const organization = await Organization.findById(organizationId);
  if (!organization) {
    const err = new Error('Organization not found.');
    err.statusCode = 404;
    throw err;
  }

  const quote = await resolveAuthorizedOrgQuote(organization, { planCode, billingCycle });

  const txn = await PaymentTransaction.create({
    organizationId: organization._id,
    gateway: 'upi_bank_direct',
    paymentMethod: upiAppOrBank || 'UPI / Bank Transfer',
    planCode: quote.planCode,
    planName: quote.planName,
    billingCycle: quote.billingCycle,
    planAmount: quote.amount,
    setupFee: quote.setupFee,
    totalAmount: quote.totalAmount,
    currency: 'INR',
    status: 'pending_verification',
    utrReference: cleanUtr,
    upiAppOrBank: upiAppOrBank || 'UPI / Bank Transfer',
    payerName: payer.name || '',
    payerEmail: payer.email || '',
    payerUserId: payer.userId || null,
    notes: notes || `Direct UPI/Bank UTR submitted: ${cleanUtr}`
  });

  await SubscriptionHistory.create({
    organizationId: organization._id,
    action: 'payment_submitted',
    planCode: quote.planCode,
    planName: quote.planName,
    billingCycle: quote.billingCycle,
    amount: quote.amount,
    setupFee: quote.setupFee,
    paymentMethod: upiAppOrBank || 'UPI / Bank Transfer',
    paymentReference: cleanUtr,
    actorId: payer.userId || null,
    actorEmail: payer.email || '',
    notes: `Direct UPI/Bank payment submitted for verification (UTR: ${cleanUtr}, Total: ₹${quote.totalAmount})`
  });

  return { transaction: txn, quote };
};

/**
 * SuperAdmin approves or rejects a pending UPI/Bank direct payment submission.
 */
export const reviewDirectPaymentSubmission = async ({
  transactionId,
  decision = 'approve',
  actor = null,
  notes = ''
}) => {
  const txn = await PaymentTransaction.findById(transactionId);
  if (!txn) {
    const err = new Error('Payment transaction not found.');
    err.statusCode = 404;
    throw err;
  }

  if (txn.status === 'paid') {
    const err = new Error('This payment transaction has already been approved and activated.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  if (decision === 'reject') {
    txn.status = 'rejected';
    txn.verifiedBy = actor?.id || actor?._id || null;
    txn.verifiedAt = now;
    txn.notes = notes || 'Payment reference rejected by Platform SuperAdmin';
    await txn.save();

    await SubscriptionHistory.create({
      organizationId: txn.organizationId,
      action: 'payment_rejected',
      planCode: txn.planCode,
      planName: txn.planName,
      billingCycle: txn.billingCycle,
      amount: txn.planAmount,
      setupFee: txn.setupFee,
      paymentMethod: txn.paymentMethod,
      paymentReference: txn.utrReference || txn.orderId,
      actorId: actor?.id || actor?._id || null,
      actorEmail: actor?.email || '',
      notes: txn.notes
    });

    return { transaction: txn, approved: false };
  }

  const { organization, subscription } = await activateOrRenewSubscription({
    organizationId: txn.organizationId,
    planCode: txn.planCode,
    billingCycle: txn.billingCycle,
    amount: txn.planAmount,
    setupFee: txn.setupFee,
    paymentMethod: txn.paymentMethod || 'UPI / Bank Transfer',
    paymentReference: txn.utrReference || txn.orderId,
    paidAt: now,
    notes: notes || `Direct UPI/Bank payment verified by SuperAdmin (UTR: ${txn.utrReference})`,
    actor,
    actionOverride: 'payment_captured'
  });

  txn.status = 'paid';
  txn.subscriptionId = subscription._id;
  txn.verifiedBy = actor?.id || actor?._id || null;
  txn.verifiedAt = now;
  txn.paidAt = now;
  await txn.save();

  return { transaction: txn, organization, subscription, approved: true };
};
