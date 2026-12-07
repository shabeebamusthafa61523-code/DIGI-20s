import bcrypt from 'bcryptjs';
import Organization from '../models/master/Organization.model.js';
import Subscription from '../models/master/Subscription.model.js';
import SubscriptionHistory from '../models/master/SubscriptionHistory.model.js';
import TenantUserLookup from '../models/master/TenantUserLookup.model.js';
import PaymentTransaction from '../models/master/PaymentTransaction.model.js';
import User from '../models/user.model.js';
import Department from '../modules/departments/department.model.js';
import Designation from '../models/designation.model.js';
import { getPlanList, getDirectPaymentBankInfo } from '../config/subscriptionPlans.js';
import { buildTenantDbName, sanitizeOrgSlug } from '../tenancy/tenantDb.js';
import { runWithTenant } from '../tenancy/tenantContext.js';
import { provisionTenantDatabase } from '../services/masterBootstrap.service.js';
import { assertUniqueGlobalEmail, upsertTenantUserLookup } from '../services/tenantSync.service.js';
import {
  getOrganizationSubscriptionState,
  getCompanyUsageCounts,
  activateOrRenewSubscription,
  extendOrganizationSubscription,
  updateSubscriptionValidity,
  invalidateOrganizationSubscriptionCache
} from '../services/subscription.service.js';
import { reviewDirectPaymentSubmission } from '../services/payment.service.js';

export const getPlatformPlans = async (_req, res) => {
  return res.json({
    success: true,
    data: {
      plans: getPlanList(),
      directPayment: getDirectPaymentBankInfo()
    }
  });
};

export const listOrganizations = async (_req, res) => {
  try {
    const organizations = await Organization.find({}).sort({ isDefault: -1, createdAt: -1 });

    const enriched = await Promise.all(
      organizations.map(async (org) => {
        const [subState, usage, pendingPaymentsCount, totalUsersCount] = await Promise.all([
          getOrganizationSubscriptionState(org._id, { bypassCache: true }),
          getCompanyUsageCounts(org.dbName),
          PaymentTransaction.countDocuments({ organizationId: org._id, status: 'pending_verification' }),
          runWithTenant(org.dbName, () => User.countDocuments({}))
        ]);

        const sub = subState.subscription;
        return {
          id: org._id,
          _id: org._id,
          name: org.name,
          slug: org.slug,
          dbName: org.dbName,
          status: org.status,
          isDefault: Boolean(org.isDefault),
          primaryEmail: org.primaryEmail || '',
          phone: org.phone || '',
          setupFeePaid: Boolean(org.setupFeePaid),
          setupFeePaidAmount: org.setupFeePaidAmount || 0,
          setupFeePaidAt: org.setupFeePaidAt || null,
          suspendedReason: org.suspendedReason || '',
          createdAt: org.createdAt,
          isSubscriptionActive: subState.isActive,
          subscriptionReason: subState.reason,
          daysRemaining: subState.daysRemaining,
          warning: subState.warning,
          pendingPaymentsCount,
          usage: {
            staffCount: usage.staffCount,
            activeClientCount: usage.activeClientCount,
            totalUsersCount,
            maxUsers: sub?.maxUsers ?? null,
            maxActiveClients: sub?.maxActiveClients ?? null
          },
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
                maxUsers: sub.maxUsers,
                maxActiveClients: sub.maxActiveClients,
                notes: sub.notes || ''
              }
            : null
        };
      })
    );

    return res.json({ success: true, data: enriched });
  } catch (error) {
    console.error('listOrganizations Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const createOrganization = async (req, res) => {
  try {
    const {
      name,
      slug: rawSlug,
      primaryEmail,
      phone,
      adminName,
      adminEmail,
      adminPassword,
      adminPhone,
      initialPlanCode,
      initialBillingCycle,
      initialPaymentMethod,
      initialPaymentReference
    } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, message: 'Organization name is required.' });
    }

    const cleanSlug = sanitizeOrgSlug(rawSlug || name);
    const existingSlug = await Organization.findOne({ slug: cleanSlug });
    if (existingSlug) {
      return res.status(409).json({ success: false, message: `Organization slug "${cleanSlug}" already exists.` });
    }

    let dbName = buildTenantDbName(cleanSlug);
    const existingDb = await Organization.findOne({ dbName });
    if (existingDb) {
      dbName = buildTenantDbName(`${cleanSlug}-${Date.now().toString(36).slice(-4)}`);
    }

    if (adminEmail) {
      await assertUniqueGlobalEmail(adminEmail);
    }

    const organization = await Organization.create({
      name: String(name).trim(),
      slug: cleanSlug,
      dbName,
      status: 'active',
      isDefault: false,
      primaryEmail: String(primaryEmail || adminEmail || '').toLowerCase().trim(),
      phone: String(phone || adminPhone || '').trim(),
      setupFeePaid: false,
      createdBy: req.user?.id || null
    });

    // Provision default Designations & Departments inside the new tenant DB
    await provisionTenantDatabase(dbName);

    let createdAdmin = null;
    if (adminEmail && adminPassword) {
      createdAdmin = await runWithTenant(dbName, async () => {
        const hrDept = await Department.findOne({ code: 'HR' });
        const adminDesig = await Designation.findOne({ name: 'Admin' });
        const passwordHash = await bcrypt.hash(String(adminPassword), 10);

        const adminUser = await User.create({
          name: adminName || `${organization.name} Admin`,
          email: String(adminEmail).toLowerCase().trim(),
          phone: adminPhone || phone || '0000000000',
          role: 'admin',
          role_id: '2',
          isSuperAdmin: false,
          department: hrDept ? hrDept.name : 'HR & Admin',
          departmentId: hrDept ? hrDept._id : undefined,
          designation: adminDesig ? adminDesig.name : 'Admin',
          designationId: adminDesig ? adminDesig._id : undefined,
          password: passwordHash,
          passwordHash,
          status: 'active',
          isActive: true
        });

        await upsertTenantUserLookup(adminUser, organization);
        return {
          id: adminUser._id,
          name: adminUser.name,
          email: adminUser.email,
          role: adminUser.role
        };
      });
    }

    let initialSub = null;
    if (initialPlanCode) {
      const activated = await activateOrRenewSubscription({
        organizationId: organization._id,
        planCode: initialPlanCode,
        billingCycle: initialBillingCycle || 'monthly',
        paymentMethod: initialPaymentMethod || 'manual',
        paymentReference: initialPaymentReference || '',
        actor: req.user,
        actionOverride: 'activated',
        notes: 'Initial subscription activated during organization onboarding'
      });
      initialSub = activated.subscription;
    }

    await SubscriptionHistory.create({
      organizationId: organization._id,
      subscriptionId: initialSub?._id || null,
      action: 'created',
      planCode: initialSub?.planCode || '',
      planName: initialSub?.planName || '',
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || '',
      notes: `Organization created (${organization.name}, db: ${organization.dbName})`
    });

    return res.status(201).json({
      success: true,
      message: `Organization "${organization.name}" created with isolated DB "${organization.dbName}".`,
      data: {
        organization,
        adminUser: createdAdmin,
        subscription: initialSub
      }
    });
  } catch (error) {
    console.error('createOrganization Error:', error);
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const upsertOrganizationSubscription = async (req, res) => {
  try {
    const { id } = req.params;
    const {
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
      notes = ''
    } = req.body || {};

    const result = await activateOrRenewSubscription({
      organizationId: id,
      planCode,
      billingCycle,
      amount,
      setupFee,
      startDate,
      endDate,
      maxUsers,
      maxActiveClients,
      paymentMethod,
      paymentReference,
      notes,
      actor: req.user
    });

    return res.json({
      success: true,
      message: `Subscription updated for ${result.organization.name}.`,
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const quickExtendOrganizationSubscription = async (req, res) => {
  try {
    const { id } = req.params;
    const { days = 30, notes = '' } = req.body || {};
    const result = await extendOrganizationSubscription({
      organizationId: id,
      days: Number(days),
      actor: req.user,
      notes
    });
    return res.json({
      success: true,
      message: `Subscription extended by +${days} days.`,
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const editOrganizationSubscriptionValidity = async (req, res) => {
  try {
    const { id } = req.params;
    const { startDate, endDate, maxUsers, maxActiveClients, notes = '' } = req.body || {};

    if (!startDate && !endDate) {
      return res.status(400).json({ success: false, message: 'Provide startDate and/or endDate to update validity.' });
    }

    const result = await updateSubscriptionValidity({
      organizationId: id,
      startDate,
      endDate,
      maxUsers,
      maxActiveClients,
      notes,
      actor: req.user
    });

    return res.json({
      success: true,
      message: `Validity updated for ${result.organization.name}.`,
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const updateOrganizationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reason = '' } = req.body || {};

    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be "active" or "suspended".' });
    }

    const org = await Organization.findById(id);
    if (!org) {
      return res.status(404).json({ success: false, message: 'Organization not found.' });
    }

    org.status = status;
    org.suspendedReason = status === 'suspended' ? reason : '';
    org.suspendedAt = status === 'suspended' ? new Date() : null;
    await org.save();

    await SubscriptionHistory.create({
      organizationId: org._id,
      action: status === 'suspended' ? 'suspended' : 'unsuspended',
      actorId: req.user?.id || null,
      actorEmail: req.user?.email || '',
      notes: reason || `Organization ${status} by Platform SuperAdmin`
    });

    // Immediate lockout / unlock via instant cache invalidation
    invalidateOrganizationSubscriptionCache(org._id);

    return res.json({
      success: true,
      message: `Organization "${org.name}" is now ${status}.`,
      data: org
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getOrganizationHistory = async (req, res) => {
  try {
    const { id } = req.params;
    const [history, payments] = await Promise.all([
      SubscriptionHistory.find({ organizationId: id }).sort({ createdAt: -1 }).limit(100),
      PaymentTransaction.find({ organizationId: id }).sort({ createdAt: -1 }).limit(50)
    ]);

    return res.json({
      success: true,
      data: {
        history,
        payments
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getOrganizationUsers = async (req, res) => {
  try {
    const { id } = req.params;
    const org = await Organization.findById(id);
    if (!org) {
      return res.status(404).json({ success: false, message: 'Organization not found.' });
    }

    const users = await runWithTenant(org.dbName, async () => {
      return User.find({}, { password: 0, passwordHash: 0, __v: 0 })
        .populate('departmentId', 'name')
        .populate('designationId', 'name')
        .sort({ createdAt: -1 });
    });

    return res.json({
      success: true,
      data: {
        organization: { id: org._id, name: org.name, slug: org.slug, dbName: org.dbName },
        users
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const listPlatformPayments = async (req, res) => {
  try {
    const { status, organizationId } = req.query || {};
    const filter = {};
    if (status) filter.status = status;
    if (organizationId) filter.organizationId = organizationId;

    const payments = await PaymentTransaction.find(filter)
      .populate('organizationId', 'name slug setupFeePaid')
      .sort({ createdAt: -1 })
      .limit(200);

    return res.json({ success: true, data: payments });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const reviewPlatformPayment = async (req, res) => {
  try {
    const { transactionId } = req.params;
    const { decision = 'approve', notes = '' } = req.body || {};
    if (!['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'decision must be "approve" or "reject".' });
    }

    const result = await reviewDirectPaymentSubmission({
      transactionId,
      decision,
      actor: req.user,
      notes
    });

    return res.json({
      success: true,
      message: decision === 'approve'
        ? 'Payment approved and organization subscription activated.'
        : 'Payment reference rejected.',
      data: result
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};
