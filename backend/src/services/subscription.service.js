import Organization from '../models/master/Organization.model.js';
import Subscription from '../models/master/Subscription.model.js';
import SubscriptionHistory from '../models/master/SubscriptionHistory.model.js';
import User from '../models/user.model.js';
import Client from '../models/client.model.js';
import { runWithTenant, getDefaultPrimaryDbName } from '../tenancy/tenantContext.js';
import {
  BILLING_CYCLE_MONTHS,
  KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
  getPlanPreset
} from '../config/subscriptionPlans.js';

const CACHE_TTL_MS = 60 * 1000;
const subscriptionStateCache = new Map();

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Format a Date into YYYY-MM-DD in Asia/Kolkata (IST).
 */
export const getISTDateParts = (dateInput = new Date()) => {
  const d = new Date(dateInput);
  const istTime = new Date(d.getTime() + IST_OFFSET_MS);
  const year = istTime.getUTCFullYear();
  const month = istTime.getUTCMonth() + 1;
  const day = istTime.getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return {
    year,
    month,
    day,
    dayKey: `${year}-${pad(month)}-${pad(day)}`
  };
};

export const getTodayDayKeyIST = (dateInput = new Date()) => {
  return getISTDateParts(dateInput).dayKey;
};

/**
 * Normalize start date to 00:00:00.000+05:30 (IST).
 */
export const normalizeStartOfDayIST = (dateInput = new Date()) => {
  const { dayKey } = getISTDateParts(dateInput);
  return new Date(`${dayKey}T00:00:00.000+05:30`);
};

/**
 * Normalize end date to 23:59:59.999+05:30 (IST).
 */
export const normalizeEndOfDayIST = (dateInput = new Date()) => {
  const { dayKey } = getISTDateParts(dateInput);
  return new Date(`${dayKey}T23:59:59.999+05:30`);
};

/**
 * Compute calendar end date from a start date and number of months in IST.
 */
export const addMonthsIST = (startDateInput, months = 1) => {
  const { year, month, day } = getISTDateParts(startDateInput);
  const totalMonths = (year * 12 + (month - 1)) + Number(months || 1);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12; // 0-11
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, lastDayOfTargetMonth);
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = `${targetYear}-${pad(targetMonthIndex + 1)}-${pad(targetDay)}`;
  return new Date(`${dayKey}T23:59:59.999+05:30`);
};

export const addDaysIST = (baseDateInput, days = 30) => {
  const normalizedEnd = normalizeEndOfDayIST(baseDateInput);
  const future = new Date(normalizedEnd.getTime() + Number(days) * DAY_MS);
  return normalizeEndOfDayIST(future);
};

/**
 * Compute calendar days remaining between today (IST) and endDate (IST).
 * Returns 0 on the final day, 1..4 in the 4-day window, and <0 when overdue.
 */
export const computeDaysRemainingIST = (endDate, now = new Date()) => {
  if (!endDate) return null;
  const nowStart = normalizeStartOfDayIST(now).getTime();
  const endStart = normalizeStartOfDayIST(endDate).getTime();
  return Math.round((endStart - nowStart) / DAY_MS);
};

export const invalidateOrganizationSubscriptionCache = (organizationId) => {
  if (!organizationId) {
    subscriptionStateCache.clear();
    return;
  }
  subscriptionStateCache.delete(String(organizationId));
};

/**
 * Determines if a user belongs to HR or Admin roles/departments.
 * Used to restrict 4-day expiry warnings strictly to HR & Admin users.
 */
export const isHrOrAdminUser = (user) => {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase().trim();
  const roleId = String(user.role_id || user.roleId || '').trim();
  const isSuper = Boolean(user.isSuperAdmin === true || user.is_super_admin === true || role === 'superadmin' || roleId === '0');
  if (isSuper) return false;

  const dept = String(user.department || user.departmentId?.name || '').toLowerCase().trim();
  const desig = String(user.designation || user.designationId?.name || '').toLowerCase().trim();

  if (['1', '2'].includes(roleId)) return true;
  if (['hr', 'admin', 'md', 'coo', 'executive_director'].includes(role)) return true;
  if (dept.includes('hr') || dept.includes('admin')) return true;
  if (desig.includes('hr') || desig === 'admin' || desig.includes('human resource')) return true;

  return false;
};

/**
 * Fetch live staff & active client counts inside an organization's tenant DB.
 */
export const getCompanyUsageCounts = async (dbName) => {
  const targetDb = dbName || getDefaultPrimaryDbName();
  return runWithTenant(targetDb, async () => {
    const [staffCount, activeClientCount] = await Promise.all([
      User.countDocuments({
        isActive: true,
        status: 'active',
        isSuperAdmin: { $ne: true },
        is_super_admin: { $ne: true },
        role_id: { $nin: ['0', 0, '10', 10] },
        role: { $nin: ['superadmin', 'Superadmin', 'Super Admin', 'student', 'Student'] }
      }),
      Client.countDocuments({ status: 'Active' })
    ]);
    return { staffCount, activeClientCount };
  });
};

export const buildSubscriptionWarning = (subscription, now = new Date()) => {
  if (!subscription || subscription.status !== 'active' || !subscription.endDate) {
    return null;
  }
  const daysRemaining = computeDaysRemainingIST(subscription.endDate, now);
  if (daysRemaining === null || daysRemaining < 0 || daysRemaining > 4) {
    return null;
  }

  const endDayKey = getTodayDayKeyIST(subscription.endDate);
  const message =
    daysRemaining === 0
      ? `Urgent: Your organization's ${subscription.planName} subscription expires today (${endDayKey}). Renew immediately to avoid service interruption.`
      : `Reminder: Your organization's ${subscription.planName} subscription expires in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'} (${endDayKey}). Please renew to avoid interruption.`;

  return {
    code: 'SUBSCRIPTION_EXPIRING_SOON',
    daysRemaining,
    endDate: subscription.endDate,
    endDayKey,
    planCode: subscription.planCode,
    planName: subscription.planName,
    message,
    contact: 'KOD BRAND | mail: kodbrandsolution@gmail.com | ph no: +91 967 800 7291'
  };
};

/**
 * Evaluate organization + subscription status in digi_master (cached 60s unless bypassed).
 */
export const getOrganizationSubscriptionState = async (organizationId, { bypassCache = false } = {}) => {
  if (!organizationId) {
    return {
      isActive: false,
      reason: 'unsubscribed',
      organization: null,
      subscription: null,
      daysRemaining: null,
      warning: null,
      message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
    };
  }

  const key = String(organizationId);
  const now = new Date();

  if (!bypassCache && subscriptionStateCache.has(key)) {
    const cached = subscriptionStateCache.get(key);
    const cacheFresh = Date.now() - cached.cachedAt < CACHE_TTL_MS;
    const stillBeforeEnd = !cached.subscription?.endDate || now.getTime() <= new Date(cached.subscription.endDate).getTime();
    if (cacheFresh && (!cached.isActive || stillBeforeEnd)) {
      return cached.state;
    }
  }

  const organization = await Organization.findById(organizationId);
  if (!organization) {
    return {
      isActive: false,
      reason: 'organization_not_found',
      organization: null,
      subscription: null,
      daysRemaining: null,
      warning: null,
      message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
    };
  }

  if (organization.status === 'suspended') {
    const state = {
      isActive: false,
      reason: 'suspended',
      organization,
      subscription: await Subscription.findOne({ organizationId }).sort({ createdAt: -1 }),
      daysRemaining: null,
      warning: null,
      message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
    };
    subscriptionStateCache.set(key, { state, subscription: state.subscription, isActive: false, cachedAt: Date.now() });
    return state;
  }

  // Pick latest subscription (preferring active, fallback to most recent)
  let subscription = await Subscription.findOne({ organizationId, status: 'active' }).sort({ endDate: -1, createdAt: -1 });
  if (!subscription) {
    subscription = await Subscription.findOne({ organizationId }).sort({ createdAt: -1 });
  }

  if (!subscription) {
    const state = {
      isActive: false,
      reason: 'unsubscribed',
      organization,
      subscription: null,
      daysRemaining: null,
      warning: null,
      message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
    };
    subscriptionStateCache.set(key, { state, subscription: null, isActive: false, cachedAt: Date.now() });
    return state;
  }

  // Auto-expire if past endDate
  if (subscription.status === 'active' && now.getTime() > new Date(subscription.endDate).getTime()) {
    subscription.status = 'expired';
    await subscription.save();

    await SubscriptionHistory.create({
      organizationId: organization._id,
      subscriptionId: subscription._id,
      action: 'expired',
      planCode: subscription.planCode,
      planName: subscription.planName,
      billingCycle: subscription.billingCycle,
      amount: subscription.amount,
      setupFee: subscription.setupFee,
      startDate: subscription.startDate,
      endDate: subscription.endDate,
      maxUsers: subscription.maxUsers,
      maxActiveClients: subscription.maxActiveClients,
      notes: 'Subscription expired automatically past IST end date.'
    });
  }

  if (subscription.status !== 'active') {
    const state = {
      isActive: false,
      reason: subscription.status === 'suspended' ? 'suspended' : 'expired',
      organization,
      subscription,
      daysRemaining: computeDaysRemainingIST(subscription.endDate, now),
      warning: null,
      message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE
    };
    subscriptionStateCache.set(key, { state, subscription, isActive: false, cachedAt: Date.now() });
    return state;
  }

  const daysRemaining = computeDaysRemainingIST(subscription.endDate, now);
  const warning = buildSubscriptionWarning(subscription, now);

  const state = {
    isActive: true,
    reason: 'active',
    organization,
    subscription,
    daysRemaining,
    warning,
    message: null
  };
  subscriptionStateCache.set(key, { state, subscription, isActive: true, cachedAt: Date.now() });
  return state;
};

/**
 * Enforce staff seat capacity limit before creating/reactivating an active staff user.
 */
export const assertCanAddStaff = async (organizationId, dbName) => {
  if (!organizationId) return; // Unbound single-DB fallback safety
  const state = await getOrganizationSubscriptionState(organizationId, { bypassCache: true });
  if (!state.isActive || !state.subscription) {
    const err = new Error(KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE);
    err.statusCode = 403;
    err.code = 'SUBSCRIPTION_REQUIRED';
    throw err;
  }

  const maxUsers = state.subscription.maxUsers;
  if (maxUsers === null || maxUsers === undefined) return;

  const { staffCount } = await getCompanyUsageCounts(dbName || state.organization?.dbName);
  if (staffCount >= maxUsers) {
    const err = new Error(
      `Staff seat limit reached (${staffCount}/${maxUsers} active staff on ${state.subscription.planName} plan). ` +
      `Please upgrade your plan or contact KOD BRAND\nmail: kodbrandsolution@gmail.com\nph no: +91 967 800 7291`
    );
    err.statusCode = 403;
    err.code = 'PLAN_STAFF_LIMIT_REACHED';
    throw err;
  }
};

/**
 * Enforce active client limit before creating/reactivating an Active client.
 */
export const assertCanAddActiveClient = async (organizationId, dbName) => {
  if (!organizationId) return;
  const state = await getOrganizationSubscriptionState(organizationId, { bypassCache: true });
  if (!state.isActive || !state.subscription) {
    const err = new Error(KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE);
    err.statusCode = 403;
    err.code = 'SUBSCRIPTION_REQUIRED';
    throw err;
  }

  const maxActiveClients = state.subscription.maxActiveClients;
  if (maxActiveClients === null || maxActiveClients === undefined) return;

  const { activeClientCount } = await getCompanyUsageCounts(dbName || state.organization?.dbName);
  if (activeClientCount >= maxActiveClients) {
    const err = new Error(
      `Active client limit reached (${activeClientCount}/${maxActiveClients} active clients on ${state.subscription.planName} plan). ` +
      `Please upgrade your plan or contact KOD BRAND\nmail: kodbrandsolution@gmail.com\nph no: +91 967 800 7291`
    );
    err.statusCode = 403;
    err.code = 'PLAN_CLIENT_LIMIT_REACHED';
    throw err;
  }
};

/**
 * Compute authoritative plan pricing & one-time setup fee for an organization.
 */
export const calculatePlanQuote = (organization, { planCode = 'starter', billingCycle = 'monthly', customAmount, customSetupFee, customMaxUsers, customMaxActiveClients }) => {
  const normalizedPlan = String(planCode || 'starter').toLowerCase().trim();
  const normalizedCycle = String(billingCycle || 'monthly').toLowerCase().trim();
  const preset = getPlanPreset(normalizedPlan);

  const planName = preset ? preset.name : 'Custom';
  let amount = 0;

  if (customAmount !== undefined && customAmount !== null && customAmount !== '') {
    amount = Number(customAmount);
  } else if (preset) {
    amount = Number(preset.pricing[normalizedCycle] ?? preset.pricing.monthly);
  }

  let setupFee = 0;
  if (customSetupFee !== undefined && customSetupFee !== null && customSetupFee !== '') {
    setupFee = Number(customSetupFee);
  }

  const maxUsers = customMaxUsers !== undefined && customMaxUsers !== '' && customMaxUsers !== null
    ? Number(customMaxUsers)
    : (preset ? preset.maxUsers : null);

  const maxActiveClients = customMaxActiveClients !== undefined
    ? (customMaxActiveClients === '' || customMaxActiveClients === null ? null : Number(customMaxActiveClients))
    : (preset ? preset.maxActiveClients : null);

  return {
    planCode: preset ? preset.code : 'custom',
    planName,
    billingCycle: normalizedCycle,
    amount: Math.max(0, Number.isFinite(amount) ? amount : 0),
    setupFee: Math.max(0, Number.isFinite(setupFee) ? setupFee : 0),
    totalAmount: Math.max(0, Number.isFinite(amount) ? amount : 0) + Math.max(0, Number.isFinite(setupFee) ? setupFee : 0),
    maxUsers: Number.isFinite(maxUsers) ? maxUsers : null,
    maxActiveClients: Number.isFinite(maxActiveClients) ? maxActiveClients : null,
    setupFeeAlreadyPaid: Boolean(organization?.setupFeePaid)
  };
};

/**
 * Resolve ONLY the plan configured for a specific organization (from active/latest Subscription).
 * Returns [] if no plan has been assigned to the organization yet.
 */
export const getAssignedPlansForOrganization = async (organization) => {
  if (!organization?._id) return [];

  let sub = await Subscription.findOne({ organizationId: organization._id, status: 'active' }).sort({ endDate: -1, createdAt: -1 });
  if (!sub) {
    sub = await Subscription.findOne({ organizationId: organization._id }).sort({ createdAt: -1 });
  }

  if (!sub) {
    return [];
  }

  const preset = getPlanPreset(sub.planCode);
  if (preset) {
    return [
      {
        ...preset,
        assignedBillingCycle: sub.billingCycle || 'monthly',
        setupFee: 0,
        applicableSetupFee: 0
      }
    ];
  }

  // Custom plan configured by Platform SuperAdmin
  const customAmount = Number(sub.amount || 0);
  return [
    {
      code: 'custom',
      name: sub.planName || 'Custom',
      tagline: 'Custom plan configured for your organization',
      currency: sub.currency || 'INR',
      assignedBillingCycle: sub.billingCycle || 'monthly',
      pricing: {
        monthly: customAmount,
        '6_months': customAmount,
        '12_months': customAmount,
        custom: customAmount
      },
      setupFee: 0,
      applicableSetupFee: 0,
      maxUsers: sub.maxUsers ?? null,
      maxActiveClients: sub.maxActiveClients ?? null,
      allFeaturesUnlocked: true
    }
  ];
};

/**
 * Activate, renew, or extend an organization's subscription.
 */
export const activateOrRenewSubscription = async ({
  organizationId,
  planCode = 'starter',
  billingCycle = 'monthly',
  amount,
  setupFee,
  startDate,
  endDate,
  maxUsers,
  maxActiveClients,
  paymentMethod = 'manual',
  paymentReference = '',
  paymentOrderId = '',
  paymentId = '',
  paidAt = new Date(),
  notes = '',
  actor = null,
  actionOverride = null
}) => {
  const organization = await Organization.findById(organizationId);
  if (!organization) {
    const err = new Error('Organization not found.');
    err.statusCode = 404;
    throw err;
  }

  const quote = calculatePlanQuote(organization, {
    planCode,
    billingCycle,
    customAmount: amount,
    customSetupFee: setupFee,
    customMaxUsers: maxUsers,
    customMaxActiveClients: maxActiveClients
  });

  const now = new Date();
  const existingActive = await Subscription.findOne({ organizationId: organization._id, status: 'active' }).sort({ endDate: -1 });

  let normalizedStart;
  let normalizedEnd;

  if (startDate && endDate) {
    normalizedStart = normalizeStartOfDayIST(startDate);
    normalizedEnd = normalizeEndOfDayIST(endDate);
  } else {
    const isExtendingCurrent = existingActive && new Date(existingActive.endDate).getTime() > now.getTime();
    const baseStart = startDate
      ? normalizeStartOfDayIST(startDate)
      : (isExtendingCurrent ? addDaysIST(existingActive.endDate, 1) : normalizeStartOfDayIST(now));

    normalizedStart = isExtendingCurrent && !startDate
      ? normalizeStartOfDayIST(existingActive.startDate)
      : normalizeStartOfDayIST(baseStart);

    const months = BILLING_CYCLE_MONTHS[quote.billingCycle] || 1;
    const periodBase = isExtendingCurrent && !startDate
      ? normalizeStartOfDayIST(addDaysIST(existingActive.endDate, 1))
      : normalizedStart;
    normalizedEnd = endDate ? normalizeEndOfDayIST(endDate) : addMonthsIST(periodBase, months);
  }

  if (normalizedEnd.getTime() < normalizedStart.getTime()) {
    const err = new Error('Subscription endDate cannot be earlier than startDate.');
    err.statusCode = 400;
    throw err;
  }

  const hadPreviousSubscription = await Subscription.exists({ organizationId: organization._id });

  // Mark older active subscriptions as expired/superseded cleanly
  if (existingActive) {
    await Subscription.updateMany(
      { organizationId: organization._id, status: 'active' },
      { $set: { status: 'expired' } }
    );
  }

  // Ensure organization status becomes active upon activation/renewal unless explicitly suspended separately
  if (organization.status === 'suspended') {
    organization.status = 'active';
    organization.suspendedReason = '';
    organization.suspendedAt = null;
  }

  if (!organization.setupFeePaid && (quote.setupFee > 0 || quote.planCode !== 'custom')) {
    organization.setupFeePaid = true;
    organization.setupFeePaidAmount = quote.setupFee;
    organization.setupFeePaidAt = paidAt || now;
  }
  await organization.save();

  const subscription = await Subscription.create({
    organizationId: organization._id,
    planCode: quote.planCode,
    planName: quote.planName,
    billingCycle: quote.billingCycle,
    amount: quote.amount,
    setupFee: quote.setupFee,
    currency: 'INR',
    paymentMethod,
    paymentReference,
    paymentOrderId,
    paymentId,
    paidAt: paidAt || now,
    status: 'active',
    startDate: normalizedStart,
    endDate: normalizedEnd,
    maxUsers: quote.maxUsers,
    maxActiveClients: quote.maxActiveClients,
    notes,
    activatedBy: actor?.id || actor?._id || null
  });

  const action = actionOverride || (hadPreviousSubscription ? 'renewed' : 'activated');

  await SubscriptionHistory.create({
    organizationId: organization._id,
    subscriptionId: subscription._id,
    action,
    planCode: subscription.planCode,
    planName: subscription.planName,
    billingCycle: subscription.billingCycle,
    amount: subscription.amount,
    setupFee: subscription.setupFee,
    paymentMethod,
    paymentReference,
    startDate: subscription.startDate,
    endDate: subscription.endDate,
    maxUsers: subscription.maxUsers,
    maxActiveClients: subscription.maxActiveClients,
    actorId: actor?.id || actor?._id || null,
    actorEmail: actor?.email || '',
    notes: notes || `Subscription ${action} (${subscription.planName} / ${subscription.billingCycle})`
  });

  invalidateOrganizationSubscriptionCache(organization._id);

  return { organization, subscription };
};

/**
 * Quick extend active or latest subscription by N days (+30d / +365d).
 */
export const extendOrganizationSubscription = async ({ organizationId, days = 30, actor = null, notes = '' }) => {
  const organization = await Organization.findById(organizationId);
  if (!organization) {
    const err = new Error('Organization not found.');
    err.statusCode = 404;
    throw err;
  }

  const latestSub = await Subscription.findOne({ organizationId: organization._id }).sort({ createdAt: -1 });
  if (!latestSub) {
    const err = new Error('No existing subscription found to extend. Activate a plan first.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  const baseDate = new Date(latestSub.endDate).getTime() > now.getTime() ? latestSub.endDate : now;
  latestSub.endDate = addDaysIST(baseDate, Number(days));
  latestSub.status = 'active';
  latestSub.lastWarningNotificationDayKey = null;
  await latestSub.save();

  if (organization.status === 'suspended') {
    organization.status = 'active';
    organization.suspendedReason = '';
    organization.suspendedAt = null;
    await organization.save();
  }

  await SubscriptionHistory.create({
    organizationId: organization._id,
    subscriptionId: latestSub._id,
    action: 'extended',
    planCode: latestSub.planCode,
    planName: latestSub.planName,
    billingCycle: latestSub.billingCycle,
    amount: 0,
    setupFee: 0,
    startDate: latestSub.startDate,
    endDate: latestSub.endDate,
    maxUsers: latestSub.maxUsers,
    maxActiveClients: latestSub.maxActiveClients,
    actorId: actor?.id || actor?._id || null,
    actorEmail: actor?.email || '',
    notes: notes || `Extended subscription by +${days} days`
  });

  invalidateOrganizationSubscriptionCache(organization._id);
  return { organization, subscription: latestSub };
};

/**
 * Directly edit validity dates (startDate / endDate in IST) and optional caps on the active/latest subscription.
 */
export const updateSubscriptionValidity = async ({
  organizationId,
  startDate,
  endDate,
  maxUsers,
  maxActiveClients,
  notes = '',
  actor = null
}) => {
  const organization = await Organization.findById(organizationId);
  if (!organization) {
    const err = new Error('Organization not found.');
    err.statusCode = 404;
    throw err;
  }

  let targetSub = await Subscription.findOne({ organizationId: organization._id, status: 'active' }).sort({ endDate: -1 });
  if (!targetSub) {
    targetSub = await Subscription.findOne({ organizationId: organization._id }).sort({ createdAt: -1 });
  }
  if (!targetSub) {
    const err = new Error('No existing subscription found to edit. Please activate a subscription first.');
    err.statusCode = 400;
    throw err;
  }

  const nextStart = startDate ? normalizeStartOfDayIST(startDate) : normalizeStartOfDayIST(targetSub.startDate);
  const nextEnd = endDate ? normalizeEndOfDayIST(endDate) : normalizeEndOfDayIST(targetSub.endDate);

  if (nextEnd.getTime() < nextStart.getTime()) {
    const err = new Error('Subscription endDate cannot be earlier than startDate.');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  targetSub.startDate = nextStart;
  targetSub.endDate = nextEnd;
  targetSub.status = nextEnd.getTime() >= now.getTime() ? 'active' : 'expired';
  targetSub.lastWarningNotificationDayKey = null;

  if (maxUsers !== undefined) {
    targetSub.maxUsers = (maxUsers === '' || maxUsers === null) ? null : Number(maxUsers);
  }
  if (maxActiveClients !== undefined) {
    targetSub.maxActiveClients = (maxActiveClients === '' || maxActiveClients === null) ? null : Number(maxActiveClients);
  }
  if (notes) {
    targetSub.notes = notes;
  }

  await targetSub.save();

  if (targetSub.status === 'active' && organization.status === 'suspended') {
    organization.status = 'active';
    organization.suspendedReason = '';
    organization.suspendedAt = null;
    await organization.save();
  }

  await SubscriptionHistory.create({
    organizationId: organization._id,
    subscriptionId: targetSub._id,
    action: 'updated',
    planCode: targetSub.planCode,
    planName: targetSub.planName,
    billingCycle: targetSub.billingCycle,
    amount: targetSub.amount,
    setupFee: 0,
    startDate: targetSub.startDate,
    endDate: targetSub.endDate,
    maxUsers: targetSub.maxUsers,
    maxActiveClients: targetSub.maxActiveClients,
    actorId: actor?.id || actor?._id || null,
    actorEmail: actor?.email || '',
    notes: notes || `Validity updated (${getTodayDayKeyIST(nextStart)} → ${getTodayDayKeyIST(nextEnd)} IST)`
  });

  invalidateOrganizationSubscriptionCache(organization._id);
  return { organization, subscription: targetSub };
};
