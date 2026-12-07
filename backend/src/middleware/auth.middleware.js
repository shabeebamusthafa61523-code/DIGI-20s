// middleware/auth.middleware.js

import jwt from 'jsonwebtoken';
import { sendError } from '../utils/response.helper.js';
import redis from '../config/redis.js';
import { runWithTenant, getDefaultPrimaryDbName } from '../tenancy/tenantContext.js';
import { getOrganizationSubscriptionState } from '../services/subscription.service.js';
import { KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE } from '../config/subscriptionPlans.js';
import { issuePreAuthPaymentToken } from '../services/payment.service.js';
import TenantUserLookup from '../models/master/TenantUserLookup.model.js';
import Organization from '../models/master/Organization.model.js';

const resolveJwtSecret = () => process.env.JWT_SECRET || 'supersecretjwtkey_12345';

const sendSubscriptionBlockedResponse = (res, subState, reqUser = null) => {
  const org = subState?.organization;
  const allowDirectPayment = Boolean(org);
  const paymentSessionToken = allowDirectPayment && reqUser
    ? issuePreAuthPaymentToken({
        userId: reqUser.id || reqUser._id || 'session',
        email: reqUser.email || '',
        name: reqUser.name || '',
        organizationId: org._id,
        role: reqUser.role || 'employee',
        role_id: reqUser.role_id || '3'
      })
    : null;

  return res.status(403).json({
    success: false,
    code: 'SUBSCRIPTION_REQUIRED',
    reason: subState?.reason || 'unsubscribed',
    message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
    detail: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
    canPayDirectly: Boolean(allowDirectPayment && paymentSessionToken),
    paymentSessionToken,
    organizationName: org?.name || '',
    setupFeePaid: Boolean(org?.setupFeePaid)
  });
};

const hydrateTenantAndRun = async (req, res, next, { checkSlidingSession = false } = {}) => {
  const userId = req.user?.id || req.user?._id || req.user?.userId;
  const rId = String(req.user?.role_id || req.user?.roleId || '').trim();
  const rName = String(req.user?.role || '').toLowerCase().trim();
  const isSuperAdmin = Boolean(
    req.user?.isSuperAdmin === true ||
    req.user?.is_super_admin === true ||
    rId === '0' ||
    rName === 'superadmin' ||
    rName === 'super_admin' ||
    rName.includes('super')
  );

  if (isSuperAdmin) {
    req.user.isSuperAdmin = true;
    req.user.role = 'superadmin';
    req.user.role_id = '0';

    // Optional tenant scoping header for SuperAdmin inspection
    let targetDb = req.user.tenantDb || getDefaultPrimaryDbName();
    let targetOrgId = req.user.organizationId || null;

    const headerOrgId = req.headers['x-organization-id'];
    if (headerOrgId) {
      try {
        const scopedOrg = await Organization.findById(headerOrgId);
        if (scopedOrg) {
          targetDb = scopedOrg.dbName;
          targetOrgId = String(scopedOrg._id);
        }
      } catch (e) {
        // Ignore invalid org header
      }
    }

    return runWithTenant(
      {
        dbName: targetDb,
        organizationId: targetOrgId,
        userId,
        isSuperAdmin: true
      },
      () => next()
    );
  }

  // Non-SuperAdmin: resolve organizationId and dbName
  let organizationId = req.user?.organizationId || null;
  let tenantDb = req.user?.tenantDb || null;

  if (!organizationId || !tenantDb) {
    const cleanEmail = req.user?.email ? String(req.user.email).toLowerCase().trim() : null;
    const lookup = await TenantUserLookup.findOne(
      userId
        ? (cleanEmail ? { $or: [{ userId }, { email: cleanEmail }] } : { userId })
        : { email: cleanEmail }
    );

    if (lookup) {
      organizationId = String(lookup.organizationId);
      tenantDb = lookup.dbName;
    } else {
      const defaultOrg = await Organization.findOne({ isDefault: true });
      if (defaultOrg) {
        organizationId = String(defaultOrg._id);
        tenantDb = defaultOrg.dbName;
      }
    }
  }

  req.user.organizationId = organizationId;
  req.user.tenantDb = tenantDb || getDefaultPrimaryDbName();

  // Enforce cached active subscription check on every request
  const subState = await getOrganizationSubscriptionState(organizationId);
  if (!subState.isActive) {
    return sendSubscriptionBlockedResponse(res, subState, req.user);
  }

  req.organizationSubscription = subState;

  if (checkSlidingSession) {
    try {
      if (redis && redis.status === 'ready' && userId) {
        const sessionKey = `session:active:${userId}`;
        const sessionExists = await redis.exists(sessionKey);
        if (sessionExists) {
          await redis.expire(sessionKey, 1800);
        } else {
          await redis.set(sessionKey, 'active', 'EX', 1800);
        }
      }
    } catch (redisError) {
      console.warn('Redis session verification failed, skipping check:', redisError.message);
    }
  }

  return runWithTenant(
    {
      dbName: req.user.tenantDb,
      organizationId: req.user.organizationId,
      userId,
      isSuperAdmin: false
    },
    () => next()
  );
};

/**
 * Token Verification Middleware (named export)
 */
export const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      return sendError(res, 'No authorization header', 401);
    }

    if (!authHeader.startsWith('Bearer ')) {
      return sendError(res, 'Invalid authorization format', 401);
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, resolveJwtSecret());

    req.user = decoded || {};
    const userId = decoded.id || decoded._id || decoded.userId;
    if (userId) {
      req.user.id = userId;
      req.user._id = userId;
      req.user.userId = userId;
    }
    if (decoded && (decoded.isSuperAdmin || String(decoded.role || '').toLowerCase() === 'superadmin' || String(decoded.role_id || '') === '0')) {
      req.user.isSuperAdmin = true;
    }

    return await hydrateTenantAndRun(req, res, next, { checkSlidingSession: false });
  } catch (error) {
    console.error('JWT Verification Error:', error);
    return sendError(res, error.message || 'Unauthorized access', 401);
  }
};

/**
 * Strict SuperAdmin guard for /api/v1/platform/* endpoints.
 */
export const requireSuperAdmin = (req, res, next) => {
  const roleId = String(req.user?.role_id || req.user?.roleId || '').trim();
  const roleName = String(req.user?.role || '').toLowerCase().trim();
  const isSuper = Boolean(
    req.user?.isSuperAdmin === true ||
    req.user?.is_super_admin === true ||
    roleId === '0' ||
    roleName === 'superadmin' ||
    roleName === 'super_admin'
  );

  if (!isSuper) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Platform SuperAdmin privileges required.'
    });
  }
  next();
};

/**
 * Role Restriction Middleware
 * @param {Array<String>} allowedRoles - Roles allowed to mutate resources
 */
export const requireRole = (allowedRoles = []) => {
  return async (req, res, next) => {
    const roleId = String(req.user?.role_id || req.user?.roleId || '').trim();
    const roleName = String(req.user?.role || '').toLowerCase().trim();
    const userId = req.user?.id || req.user?._id || req.user?.userId;

    let isSuperAdmin =
      req.user?.isSuperAdmin === true ||
      req.user?.is_super_admin === true ||
      roleId === '0' ||
      roleName.includes('super');

    if (!isSuperAdmin && userId) {
      try {
        const User = (await import('../models/user.model.js')).default;
        const userObj = await User.findById(userId);
        if (userObj && (
          userObj.isSuperAdmin === true ||
          userObj.is_super_admin === true ||
          String(userObj.role).toLowerCase().includes('super') ||
          String(userObj.role_id) === '0' ||
          String(userObj.roleId) === '0'
        )) {
          isSuperAdmin = true;
          req.user.isSuperAdmin = true;
        }
      } catch (err) {}
    }

    if (isSuperAdmin) return next();

    if (roleId === '10' || roleName === 'student') {
      return res.status(403).json({
        success: false,
        detail: 'Access denied. Students cannot perform administrative actions.'
      });
    }

    const isAllowed = allowedRoles.some(allowed => {
      const target = allowed.toLowerCase().trim();

      if (target === 'admin') {
        return (
          roleName === 'admin' ||
          roleId === '2' ||
          roleId === '1' ||
          roleName.toUpperCase() === 'MD' ||
          roleName.toUpperCase() === 'COO'
        );
      }

      if (target === 'employee') {
        return (
          roleName === 'employee' ||
          roleName === 'staff' ||
          roleId === '3' ||
          roleId === '2'
        );
      }

      if (target === 'student') {
        return (
          roleName === 'student' ||
          roleId === '10' ||
          roleId === '4'
        );
      }

      return (
        roleName === target ||
        roleId === target
      );
    });

    if (!isAllowed) {
      return sendError(res, 'Access denied. Insufficient permissions.', 403);
    }

    next();
  };
};

/**
 * Reusable Admin / Staff Middleware for Academy & CRM Administrative mutations
 */
export const requireAdminOrStaff = (req, res, next) => {
  const roleId = String(req.user?.role_id || req.user?.roleId || '').trim();
  const roleName = String(req.user?.role || '').toLowerCase().trim();

  const isSuperAdmin = req.user?.isSuperAdmin === true || roleId === '0' || roleName.includes('super');
  if (isSuperAdmin) return next();

  if (roleId === '10' || roleName === 'student') {
    return res.status(403).json({
      success: false,
      detail: 'Access denied. Students are not authorized for administrative operations.'
    });
  }

  const isStaffOrAdmin =
    ['1', '2', '3', 'hr', 'admin', 'employee', 'staff', 'instructor', 'teacher', 'manager'].includes(roleId) ||
    ['1', '2', '3', 'hr', 'admin', 'employee', 'staff', 'instructor', 'teacher', 'manager'].includes(roleName) ||
    roleName.toUpperCase() === 'MD' || roleName.toUpperCase() === 'COO';

  if (!isStaffOrAdmin) {
    return res.status(403).json({
      success: false,
      detail: 'Access denied. Insufficient permissions for administrative operation.'
    });
  }

  next();
};

/**
 * Strict Role Access control middleware for leads and analytics
 */
export const restrictToRoles = (allowedRoles = []) => {
  return (req, res, next) => {
    const userRole = String(req.user?.role || '').toLowerCase().trim();
    const userRoleId = String(req.user?.role_id || '').trim();

    const isSuperAdmin =
      req.user?.isSuperAdmin === true ||
      req.user?.is_super_admin === true ||
      userRoleId === '0' ||
      userRole === 'superadmin' ||
      userRole === 'super_admin';

    if (isSuperAdmin) return next();

    const isAllowed = allowedRoles.some(role => {
      const target = role.toLowerCase().trim();
      return userRole === target || userRoleId === target;
    });

    if (!isAllowed) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Exclusive to digital marketing teams.'
      });
    }

    next();
  };
};

export const restrictToDepartment = (targetDeptNames = []) => {
  const allowedNames = (Array.isArray(targetDeptNames) ? targetDeptNames : [targetDeptNames]).map(n => String(n).toLowerCase().trim());
  return async (req, res, next) => {
    const role = String(req.user?.role || '').toLowerCase().trim();
    const roleId = String(req.user?.role_id || req.user?.roleId || '').trim();
    const isSuperAdmin = req.user?.isSuperAdmin === true || req.user?.is_super_admin === true || role === 'superadmin' || roleId === '0';
    const isPrivileged = isSuperAdmin || ['1', '2', 'admin', 'hr'].includes(role) || ['1', '2'].includes(roleId);
    if (isPrivileged) {
      return next();
    }

    const userId = req.user?.id || req.user?._id;
    if (userId) {
      try {
        const User = (await import('../models/user.model.js')).default;
        const userObj = await User.findById(userId).populate('departmentId', 'name');
        const deptName = String(userObj?.departmentId?.name || userObj?.department || '').toLowerCase().trim();

        if (deptName.includes('hr') || deptName.includes('admin') || deptName.includes('non-operational')) {
          return next();
        }

        const matches = allowedNames.some(target => deptName.includes(target) || target.includes(deptName));
        if (matches) return next();
      } catch (err) {
        console.error('Department restriction check error:', err);
      }
    }

    return res.status(403).json({
      success: false,
      message: 'Access denied for this department.'
    });
  };
};

/**
 * Default protectRoute middleware with tenant context + active subscription enforcement.
 */
const protectRoute = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      return res.status(401).json({
        detail: 'No authorization header'
      });
    }

    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        detail: 'Invalid authorization format'
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, resolveJwtSecret());

    req.user = decoded || {};
    const userId = decoded.id || decoded._id || decoded.userId;
    if (userId) {
      req.user.id = userId;
      req.user._id = userId;
      req.user.userId = userId;
    }
    const rId = String(req.user.role_id || req.user.roleId || '').trim();
    const rName = String(req.user.role || '').toLowerCase().trim();
    if (req.user.isSuperAdmin === true || req.user.is_super_admin === true || rId === '0' || rName.includes('super')) {
      req.user.isSuperAdmin = true;
    }

    return await hydrateTenantAndRun(req, res, next, { checkSlidingSession: true });
  } catch (error) {
    console.error('JWT ERROR:', error.message);

    return res.status(401).json({
      detail: error.message || 'Unauthorized access'
    });
  }
};

export default protectRoute;
