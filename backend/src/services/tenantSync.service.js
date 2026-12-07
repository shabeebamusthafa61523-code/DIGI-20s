import TenantUserLookup from '../models/master/TenantUserLookup.model.js';
import PlatformUser from '../models/master/PlatformUser.model.js';

export const normalizeEmail = (email) => String(email || '').toLowerCase().trim();

/**
 * Enforce global email uniqueness across PlatformUser and TenantUserLookup.
 */
export const assertUniqueGlobalEmail = async (email, excludeUserId = null) => {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return;

  const platformMatch = await PlatformUser.findOne({ email: cleanEmail });
  if (platformMatch && (!excludeUserId || String(platformMatch._id) !== String(excludeUserId) && String(platformMatch.legacyPrimaryUserId || '') !== String(excludeUserId))) {
    const err = new Error('Conflict: Email is already registered as a Platform SuperAdmin.');
    err.statusCode = 409;
    throw err;
  }

  const lookupMatch = await TenantUserLookup.findOne({ email: cleanEmail });
  if (lookupMatch && (!excludeUserId || String(lookupMatch.userId) !== String(excludeUserId))) {
    const err = new Error('Conflict: Email is already registered.');
    err.statusCode = 409;
    throw err;
  }
};

/**
 * Sync a tenant user record into digi_master TenantUserLookup.
 */
export const upsertTenantUserLookup = async (userDoc, organization) => {
  if (!userDoc || !organization) return null;

  const isSuper = Boolean(
    userDoc.isSuperAdmin === true ||
    userDoc.is_super_admin === true ||
    String(userDoc.role || '').toLowerCase() === 'superadmin' ||
    String(userDoc.role_id || '') === '0'
  );

  // SuperAdmins live in PlatformUser, not TenantUserLookup
  if (isSuper) return null;

  const cleanEmail = normalizeEmail(userDoc.email);
  if (!cleanEmail) return null;

  const activeFlag = userDoc.isActive !== false && String(userDoc.status || 'active').toLowerCase() === 'active';

  return TenantUserLookup.findOneAndUpdate(
    { userId: userDoc._id, organizationId: organization._id },
    {
      email: cleanEmail,
      organizationId: organization._id,
      dbName: organization.dbName,
      userId: userDoc._id,
      name: userDoc.name || '',
      role_id: String(userDoc.role_id || '3'),
      role: String(userDoc.role || 'employee'),
      department: String(userDoc.department || ''),
      isActive: activeFlag
    },
    { upsert: true, returnDocument: 'after' }
  );
};

export const removeTenantUserLookup = async ({ userId, email }) => {
  const conditions = [];
  if (userId) conditions.push({ userId });
  if (email) conditions.push({ email: normalizeEmail(email) });
  if (conditions.length === 0) return;

  await TenantUserLookup.deleteMany({ $or: conditions });
};
