import Organization from '../models/master/Organization.model.js';
import PlatformUser from '../models/master/PlatformUser.model.js';
import TenantUserLookup from '../models/master/TenantUserLookup.model.js';
import Subscription from '../models/master/Subscription.model.js';
import SubscriptionHistory from '../models/master/SubscriptionHistory.model.js';
import User from '../models/user.model.js';
import Designation from '../models/designation.model.js';
import Department from '../modules/departments/department.model.js';
import { getDefaultPrimaryDbName, runWithTenant } from '../tenancy/tenantContext.js';
import { sanitizeOrgSlug } from '../tenancy/tenantDb.js';
import { upsertTenantUserLookup } from './tenantSync.service.js';
import {
  normalizeStartOfDayIST,
  addMonthsIST,
  invalidateOrganizationSubscriptionCache
} from './subscription.service.js';

export const DEFAULT_DESIGNATIONS = [
  'HR Manager',
  'Graphic Designer',
  'Digital Marketer',
  'React Developer',
  'Node Developer',
  'Flutter Developer',
  'Fullstack',
  'Admin',
  'Manager'
];

export const DEFAULT_DEPARTMENTS = [
  { name: 'HR & Admin', code: 'HR' },
  { name: 'Marketing', code: 'MKT' },
  { name: 'Development', code: 'DEV' },
  { name: 'Designing', code: 'DSN' }
];

/**
 * Seed baseline Designations & Departments inside any tenant DB if empty.
 */
export const provisionTenantDatabase = async (dbName) => {
  await runWithTenant(dbName, async () => {
    const desCount = await Designation.countDocuments();
    if (desCount === 0) {
      await Designation.insertMany(DEFAULT_DESIGNATIONS.map((name) => ({ name, isActive: true })));
    }
    const deptCount = await Department.countDocuments();
    if (deptCount === 0) {
      await Department.insertMany(DEFAULT_DEPARTMENTS.map((d) => ({ name: d.name, code: d.code, status: true })));
    }
  });
};

/**
 * Idempotent startup hook run right after mongoose.connect().
 * - Registers the existing primary DB as Company #1 (starts unsubscribed unless configured)
 * - Mirrors existing SuperAdmins into PlatformUser (digi_master)
 * - Backfills all existing regular users into TenantUserLookup (digi_master)
 */
let activeBootstrapPromise = null;

export const ensureMasterBootstrap = async () => {
  if (activeBootstrapPromise) return activeBootstrapPromise;
  activeBootstrapPromise = (async () => {
    return await runMasterBootstrap();
  })();
  try {
    return await activeBootstrapPromise;
  } finally {
    activeBootstrapPromise = null;
  }
};

const runMasterBootstrap = async () => {
  const primaryDbName = getDefaultPrimaryDbName();
  const defaultOrgName = (process.env.DEFAULT_ORG_NAME || 'KOD BRAND Primary').trim();
  const defaultOrgSlug = sanitizeOrgSlug(process.env.DEFAULT_ORG_SLUG || 'primary');

  // 1. Register Company #1 idempotently
  let defaultOrg = await Organization.findOne({
    $or: [{ isDefault: true }, { dbName: primaryDbName }]
  });

  if (!defaultOrg) {
    defaultOrg = await Organization.create({
      name: defaultOrgName,
      slug: defaultOrgSlug,
      dbName: primaryDbName,
      status: 'active',
      isDefault: true,
      setupFeePaid: false
    });
    console.log(`🏢 Master Bootstrap: Registered primary DB "${primaryDbName}" as Company #1 (${defaultOrg.name}).`);
  }

  // Optional env-driven initial subscription ONLY when explicitly enabled
  if (String(process.env.DEFAULT_ORG_SUBSCRIPTION_ACTIVE || '').toLowerCase() === 'true') {
    const existingSub = await Subscription.findOne({ organizationId: defaultOrg._id });
    if (!existingSub) {
      const planCode = String(process.env.DEFAULT_ORG_SUBSCRIPTION_PLAN || 'pro').toLowerCase();
      const startDate = normalizeStartOfDayIST(new Date());
      const endDate = addMonthsIST(startDate, Number(process.env.DEFAULT_ORG_SUBSCRIPTION_MONTHS || 12));
      const sub = await Subscription.create({
        organizationId: defaultOrg._id,
        planCode: ['starter', 'growth', 'pro', 'custom'].includes(planCode) ? planCode : 'pro',
        planName: planCode === 'starter' ? 'Starter' : planCode === 'growth' ? 'Growth' : 'Pro',
        billingCycle: '12_months',
        amount: 0,
        setupFee: 0,
        currency: 'INR',
        paymentMethod: 'env_bootstrap',
        paymentReference: 'ENV_AUTO_SEED',
        paidAt: new Date(),
        status: 'active',
        startDate,
        endDate,
        maxUsers: planCode === 'starter' ? 10 : planCode === 'growth' ? 30 : 40,
        maxActiveClients: planCode === 'starter' ? 20 : planCode === 'growth' ? 40 : null
      });
      await SubscriptionHistory.create({
        organizationId: defaultOrg._id,
        subscriptionId: sub._id,
        action: 'activated',
        planCode: sub.planCode,
        planName: sub.planName,
        billingCycle: sub.billingCycle,
        amount: 0,
        setupFee: 0,
        paymentMethod: 'env_bootstrap',
        paymentReference: 'ENV_AUTO_SEED',
        startDate,
        endDate,
        maxUsers: sub.maxUsers,
        maxActiveClients: sub.maxActiveClients,
        notes: 'Bootstrapped via DEFAULT_ORG_SUBSCRIPTION_ACTIVE=true'
      });
      invalidateOrganizationSubscriptionCache(defaultOrg._id);
    }
  }

  // 2. Scan primary DB users & mirror SuperAdmins -> PlatformUser, regular users -> TenantUserLookup
  await runWithTenant(primaryDbName, async () => {
    const users = await User.find({});
    let superMirrored = 0;
    let lookupSynced = 0;

    for (const u of users) {
      const cleanEmail = String(u.email || '').toLowerCase().trim();
      if (!cleanEmail) continue;

      const isSuper = Boolean(
        u.isSuperAdmin === true ||
        u.is_super_admin === true ||
        String(u.role || '').toLowerCase() === 'superadmin' ||
        String(u.role_id || '') === '0'
      );

      if (isSuper) {
        const existingPlatform = await PlatformUser.findOne({ email: cleanEmail });
        if (!existingPlatform) {
          await PlatformUser.create({
            name: u.name || 'Super Admin',
            email: cleanEmail,
            phone: u.phone || '',
            password: u.password || u.passwordHash,
            passwordHash: u.passwordHash || u.password,
            role: 'superadmin',
            role_id: '0',
            isSuperAdmin: true,
            isActive: u.isActive !== false,
            status: u.status || 'active',
            avatar: u.avatar || u.profile_image || null,
            profile_image: u.profile_image || u.avatar || null,
            googleId: u.googleId || null,
            isGoogleAuth: Boolean(u.isGoogleAuth),
            legacyPrimaryUserId: u._id
          });
          superMirrored++;
        } else if (!existingPlatform.passwordHash && (u.passwordHash || u.password)) {
          existingPlatform.password = u.password || u.passwordHash;
          existingPlatform.passwordHash = u.passwordHash || u.password;
          await existingPlatform.save();
        }
        // Keep lookup clean: remove SuperAdmin if previously stored there
        await TenantUserLookup.deleteMany({ email: cleanEmail });
      } else {
        const existingLookup = await TenantUserLookup.findOne({ email: cleanEmail });
        if (!existingLookup) {
          await upsertTenantUserLookup(u, defaultOrg);
          lookupSynced++;
        }
      }
    }

    if (superMirrored > 0 || lookupSynced > 0) {
      console.log(`🔄 Master Bootstrap: Mirrored ${superMirrored} SuperAdmin(s) to PlatformUser & synced ${lookupSynced} user(s) to TenantUserLookup.`);
    }
  });

  // 3. Provision baseline designations/departments if Company #1 DB has none
  await provisionTenantDatabase(primaryDbName);

  return defaultOrg;
};
