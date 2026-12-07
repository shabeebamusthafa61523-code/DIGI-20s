import User from '../models/user.model.js';
import Counter from '../models/counter.model.js';
import PlatformUser from '../models/master/PlatformUser.model.js';
import TenantUserLookup from '../models/master/TenantUserLookup.model.js';
import Organization from '../models/master/Organization.model.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import redis from '../config/redis.js';
import mongoose from 'mongoose';
import { OAuth2Client } from 'google-auth-library';
import { runWithTenant, getDefaultPrimaryDbName } from '../tenancy/tenantContext.js';
import {
  getOrganizationSubscriptionState,
  isHrOrAdminUser,
  assertCanAddStaff
} from '../services/subscription.service.js';
import {
  assertUniqueGlobalEmail,
  upsertTenantUserLookup
} from '../services/tenantSync.service.js';
import { issuePreAuthPaymentToken } from '../services/payment.service.js';
import { KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE } from '../config/subscriptionPlans.js';

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretjwtkey_12345';
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const resolveJwtSecret = () => process.env.JWT_SECRET || JWT_SECRET;

const verifyAndUpgradePassword = async (accountDoc, cleanPassword) => {
  const storedPassword = accountDoc.password || accountDoc.passwordHash;
  if (!storedPassword) return false;

  const isBcrypt = storedPassword.startsWith('$2a$') || storedPassword.startsWith('$2b$') || storedPassword.startsWith('$2y$');
  if (isBcrypt) {
    try {
      return await bcrypt.compare(cleanPassword, storedPassword);
    } catch {
      return false;
    }
  }

  if (cleanPassword === storedPassword) {
    try {
      const hashedPassword = await bcrypt.hash(cleanPassword, 10);
      accountDoc.password = hashedPassword;
      accountDoc.passwordHash = hashedPassword;
      await accountDoc.save();
    } catch (upgradeErr) {
      console.error('Failed to upgrade password hash:', upgradeErr.message);
    }
    return true;
  }
  return false;
};

const setSlidingSessionKey = async (userId) => {
  try {
    if (redis && (redis.status === 'ready' || redis.status === 'connect')) {
      await redis.set(`session:active:${userId}`, 'active', 'EX', 1800);
    }
  } catch (redisError) {
    console.warn('Failed to set Redis session key during login:', redisError.message);
  }
};

const resolveDefaultOrganization = async () => {
  const primaryDb = getDefaultPrimaryDbName();
  let org = await Organization.findOne({ $or: [{ isDefault: true }, { dbName: primaryDb }] });
  if (!org) {
    org = await Organization.create({
      name: process.env.DEFAULT_ORG_NAME || 'KOD BRAND Primary',
      slug: process.env.DEFAULT_ORG_SLUG || 'primary',
      dbName: primaryDb,
      status: 'active',
      isDefault: true,
      setupFeePaid: false
    });
  }
  return org;
};

const buildTenantSubscriptionResponse = (subState, isHrAdmin) => {
  if (!subState?.subscription) return null;
  const sub = subState.subscription;
  return {
    planCode: sub.planCode,
    planName: sub.planName,
    billingCycle: sub.billingCycle,
    status: sub.status,
    startDate: sub.startDate,
    endDate: sub.endDate,
    daysRemaining: subState.daysRemaining,
    maxUsers: sub.maxUsers,
    maxActiveClients: sub.maxActiveClients,
    warning: isHrAdmin ? subState.warning : null
  };
};

export const signup = async (req, res) => {
  try {
    const {
      name, email, password, phone, role_id, status,
      designation_id, department_id, departmentId, joining_date, salary, address,
      identityType, identityNumber, profile_image,
      dateOfBirth, gender, alternatePhone, city, state, pincode,
      qualification, institution, passingYear, coursePreference,
      organizationSlug
    } = req.body;

    const cleanEmail = String(email || '').toLowerCase().trim();
    await assertUniqueGlobalEmail(cleanEmail);

    let organization = organizationSlug
      ? await Organization.findOne({ slug: String(organizationSlug).toLowerCase().trim() })
      : await resolveDefaultOrganization();

    if (!organization) {
      return res.status(404).json({ detail: 'Target organization not found.' });
    }

    return await runWithTenant(organization.dbName, async () => {
      const searchConditions = [{ email: cleanEmail }];
      if (phone) searchConditions.push({ phone });
      const existingUsers = await User.find({ $or: searchConditions });
      if (existingUsers.length > 0) {
        const conflicts = [];
        const hasEmail = existingUsers.some(u => u.email === cleanEmail);
        const hasPhone = phone && existingUsers.some(u => u.phone === phone);
        if (hasEmail) conflicts.push('Email');
        if (hasPhone) conflicts.push('Phone number');

        const msgPart = conflicts.length === 1
          ? `${conflicts[0]} is`
          : `${conflicts[0]} and ${conflicts[1]} are`;
        return res.status(400).json({ detail: `Conflict: ${msgPart} already registered.` });
      }

      const roleMap = {
        '1': 'hr',
        '2': 'admin',
        '3': 'employee',
        '4': 'digital_marketer',
        '10': 'student'
      };
      const userRole = roleMap[role_id] || String(role_id || 'employee');
      const isStudent = String(role_id) === '10' || userRole === 'student';
      const isActiveStatus = (status || 'active') === 'active';

      if (!isStudent && isActiveStatus) {
        await assertCanAddStaff(organization._id, organization.dbName);
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      let generatedStudentId = null;
      if (isStudent) {
        const currentYear = new Date().getFullYear();
        const counterId = `student_${currentYear}`;
        const counter = await Counter.findOneAndUpdate(
          { id: counterId },
          { $inc: { seq: 1 } },
          { new: true, upsert: true }
        );
        generatedStudentId = `STD-${currentYear}-${String(counter.seq).padStart(6, '0')}`;
      }

      let resolvedDesignationName = '';
      let resolvedDesignationId = null;
      if (designation_id && mongoose.Types.ObjectId.isValid(String(designation_id))) {
        const Designation = (await import('../models/designation.model.js')).default;
        const designationObj = await Designation.findById(designation_id);
        if (designationObj) {
          resolvedDesignationName = designationObj.name;
          resolvedDesignationId = designationObj._id;
        }
      }

      let resolvedDepartmentName = '';
      let resolvedDepartmentId = null;
      const deptId = departmentId || department_id;
      if (deptId && mongoose.Types.ObjectId.isValid(String(deptId))) {
        const Department = (await import('../modules/departments/department.model.js')).default;
        const departmentObj = await Department.findById(deptId);
        if (departmentObj) {
          resolvedDepartmentName = departmentObj.name;
          resolvedDepartmentId = departmentObj._id;
        }
      }

      const newUser = new User({
        name,
        email: cleanEmail,
        password: hashedPassword,
        passwordHash: hashedPassword,
        phone,
        role_id: String(role_id),
        role: userRole,
        status: status || 'active',
        isActive: isActiveStatus,
        designation: resolvedDesignationName,
        designationId: resolvedDesignationId,
        department: resolvedDepartmentName,
        departmentId: resolvedDepartmentId,
        designation_id: resolvedDesignationId ? String(resolvedDesignationId) : String(designation_id),
        joining_date: joining_date ? new Date(joining_date) : new Date(),
        salary: parseFloat(salary) || 0,
        address: address || '',
        identityType: identityType || 'aadhaar',
        identityNumber: identityNumber || '',
        profile_image: profile_image || null,
        avatar: profile_image || null,
        employeeId: generatedStudentId || cleanEmail,
        studentId: generatedStudentId,
        dateOfBirth: dateOfBirth || '',
        gender: gender || '',
        alternatePhone: alternatePhone || '',
        city: city || '',
        state: state || '',
        pincode: pincode || '',
        qualification: qualification || '',
        institution: institution || '',
        passingYear: passingYear || '',
        coursePreference: coursePreference || ''
      });

      await newUser.save();
      await upsertTenantUserLookup(newUser, organization);

      return res.status(201).json({
        message: 'Student Registration Successful!',
        userId: newUser._id,
        studentId: generatedStudentId
      });
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ detail: error.message });
  }
};

export const login = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (!email || !password) {
      return res.status(400).json({ detail: 'Email and password credentials are required.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const cleanPassword = String(password);
    const secret = resolveJwtSecret();

    // 1. Resolve PlatformUser (SuperAdmin) FIRST — bypasses all org subscription locks
    const platformUser = await PlatformUser.findOne({ email: cleanEmail });
    if (platformUser) {
      if (platformUser.status === 'blocked' || platformUser.status === 'inactive' || platformUser.isActive === false) {
        return res.status(403).json({ detail: 'Account is inactive or suspended. Please contact your administrator.' });
      }

      const validPassword = await verifyAndUpgradePassword(platformUser, cleanPassword);
      if (!validPassword) {
        return res.status(401).json({ detail: 'Invalid credentials provided.' });
      }

      const token = jwt.sign(
        {
          id: platformUser._id,
          _id: platformUser._id,
          email: platformUser.email,
          role_id: '0',
          role: 'superadmin',
          isSuperAdmin: true
        },
        secret,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
      );

      await setSlidingSessionKey(platformUser._id);
      try {
        platformUser.lastLogin = new Date();
        await platformUser.save();
      } catch {}

      return res.json({
        success: true,
        message: 'Login successful',
        token,
        subscription: null,
        user: {
          id: platformUser._id,
          _id: platformUser._id,
          name: platformUser.name,
          email: platformUser.email,
          phone: platformUser.phone || null,
          role: 'superadmin',
          role_id: '0',
          designation: 'Super Admin',
          profile_image: platformUser.profile_image || null,
          avatar: platformUser.avatar || null,
          department: 'Platform Administration',
          isActive: true,
          status: 'active',
          permissions: [],
          isSuperAdmin: true,
          createdAt: platformUser.createdAt,
          updatedAt: platformUser.updatedAt
        }
      });
    }

    // 2. Resolve TenantUserLookup (single-email login without company selector)
    let lookup = await TenantUserLookup.findOne({ email: cleanEmail });
    let organization = lookup ? await Organization.findById(lookup.organizationId) : null;

    // Fallback check against Company #1 primary DB if user was created outside standard flow
    if (!lookup || !organization) {
      const defaultOrg = await resolveDefaultOrganization();
      const legacyMatch = await runWithTenant(defaultOrg.dbName, async () => {
        return User.findOne({ email: cleanEmail });
      });

      if (!legacyMatch) {
        return res.status(401).json({ detail: 'Invalid credentials provided.' });
      }

      const isLegacySuper = Boolean(
        legacyMatch.isSuperAdmin === true ||
        legacyMatch.is_super_admin === true ||
        String(legacyMatch.role || '').toLowerCase() === 'superadmin' ||
        String(legacyMatch.role_id || '') === '0'
      );

      if (isLegacySuper) {
        const createdPlatform = await PlatformUser.create({
          name: legacyMatch.name,
          email: cleanEmail,
          phone: legacyMatch.phone || '',
          password: legacyMatch.password || legacyMatch.passwordHash,
          passwordHash: legacyMatch.passwordHash || legacyMatch.password,
          role: 'superadmin',
          role_id: '0',
          isSuperAdmin: true,
          isActive: legacyMatch.isActive !== false,
          status: legacyMatch.status || 'active',
          legacyPrimaryUserId: legacyMatch._id
        });
        const validPassword = await verifyAndUpgradePassword(createdPlatform, cleanPassword);
        if (!validPassword) {
          return res.status(401).json({ detail: 'Invalid credentials provided.' });
        }
        const token = jwt.sign(
          {
            id: createdPlatform._id,
            _id: createdPlatform._id,
            email: createdPlatform.email,
            role_id: '0',
            role: 'superadmin',
            isSuperAdmin: true
          },
          secret,
          { expiresIn: process.env.JWT_EXPIRE || '7d' }
        );
        return res.json({
          success: true,
          message: 'Login successful',
          token,
          subscription: null,
          user: {
            id: createdPlatform._id,
            _id: createdPlatform._id,
            name: createdPlatform.name,
            email: createdPlatform.email,
            role: 'superadmin',
            role_id: '0',
            isSuperAdmin: true,
            isActive: true,
            status: 'active',
            permissions: []
          }
        });
      }

      organization = defaultOrg;
      lookup = await upsertTenantUserLookup(legacyMatch, defaultOrg);
    }

    // 3. Validate credentials & subscription inside the organization's isolated DB
    return await runWithTenant(organization.dbName, async () => {
      const user = await User.findById(lookup.userId) || await User.findOne({ email: cleanEmail });
      if (!user) {
        return res.status(401).json({ detail: 'Invalid credentials provided.' });
      }

      if (user.status === 'blocked' || user.status === 'inactive' || user.isActive === false) {
        return res.status(403).json({ detail: 'Account is inactive or suspended. Please contact your administrator.' });
      }

      const validPassword = await verifyAndUpgradePassword(user, cleanPassword);
      if (!validPassword) {
        return res.status(401).json({ detail: 'Invalid credentials provided.' });
      }

      let isTeamLead = false;
      let departmentName = user.department || '';
      try {
        const Department = (await import('../modules/departments/department.model.js')).default;
        if (Department) {
          const tlExists = await Department.exists({ managerId: user._id });
          isTeamLead = !!tlExists;
          if (user.departmentId && mongoose.Types.ObjectId.isValid(String(user.departmentId))) {
            const deptObj = await Department.findById(user.departmentId).select('name');
            if (deptObj?.name) departmentName = deptObj.name;
          }
        }
      } catch (deptErr) {
        console.warn('Department lookup warning during login:', deptErr.message);
      }

      const hrAdminUser = isHrOrAdminUser({
        ...(user.toObject ? user.toObject() : user),
        department: departmentName
      });

      // 4. Verify live organization subscription (bypass cache on login)
      const subState = await getOrganizationSubscriptionState(organization._id, { bypassCache: true });
      if (!subState.isActive) {
        const allowDirectPayment = true;
        const paymentSessionToken = issuePreAuthPaymentToken({
          userId: user._id,
          email: user.email,
          name: user.name,
          organizationId: organization._id,
          role: user.role,
          role_id: user.role_id
        });

        return res.status(403).json({
          success: false,
          code: 'SUBSCRIPTION_REQUIRED',
          reason: subState.reason,
          message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
          detail: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
          canPayDirectly: allowDirectPayment,
          paymentSessionToken,
          organizationName: organization.name,
          setupFeePaid: Boolean(organization.setupFeePaid)
        });
      }

      // 5. Issue tenant-scoped JWT
      const token = jwt.sign(
        {
          id: user._id,
          _id: user._id,
          email: user.email,
          role_id: user.role_id,
          role: user.role || 'staff',
          isSuperAdmin: false,
          organizationId: String(organization._id),
          tenantDb: organization.dbName,
          departmentId: user.departmentId || null
        },
        secret,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
      );

      await setSlidingSessionKey(user._id);
      try {
        user.lastLogin = new Date();
        await user.save();
      } catch {}

      const subscriptionInfo = buildTenantSubscriptionResponse(subState, hrAdminUser);

      return res.json({
        success: true,
        message: 'Login successful',
        token,
        organization: {
          id: organization._id,
          name: organization.name,
          slug: organization.slug
        },
        subscription: subscriptionInfo,
        user: {
          id: user._id,
          _id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone || null,
          role: user.role || 'employee',
          role_id: user.role_id,
          designation: user.designation,
          designationId: user.designationId || user.designation_id,
          reportingManager: user.reportingManager || null,
          salary: user.salary ?? 0,
          profile_image: user.profile_image || null,
          department: departmentName,
          departmentId: user.departmentId || null,
          employeeId: user.employeeId || null,
          avatar: user.avatar || null,
          isActive: user.isActive ?? true,
          status: user.status || 'active',
          joining_date: user.joining_date,
          isTeamLead,
          permissions: user.permissions || [],
          isSuperAdmin: false,
          organizationId: String(organization._id),
          organizationName: organization.name,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt
        }
      });
    });
  } catch (error) {
    console.error('🚨 Login Controller Exception Error:', error);
    return res.status(500).json({ detail: error.message || 'Internal server error during authentication' });
  }
};

const normalizePhoneDigits = (val) => {
  const digits = String(val || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

export const verifyForgotPassword = async (req, res) => {
  try {
    const { email, phone } = req.body;
    if (!email || !phone) {
      return res.status(400).json({ success: false, detail: 'Email and phone number are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanInputPhone = normalizePhoneDigits(phone);

    const platformUser = await PlatformUser.findOne({ email: cleanEmail });
    if (platformUser) {
      const cleanUserPhone = normalizePhoneDigits(platformUser.phone);
      if (!cleanUserPhone || !cleanInputPhone || cleanUserPhone !== cleanInputPhone) {
        return res.status(400).json({ success: false, detail: 'Phone number does not match our records.' });
      }
      return res.status(200).json({ success: true, message: 'Credentials verified.' });
    }

    const lookup = await TenantUserLookup.findOne({ email: cleanEmail });
    const targetDb = lookup?.dbName || getDefaultPrimaryDbName();

    return await runWithTenant(targetDb, async () => {
      const user = await User.findOne({ email: cleanEmail });
      if (!user) {
        return res.status(404).json({ success: false, detail: 'User profile not found with this email.' });
      }

      const cleanUserPhone = normalizePhoneDigits(user.phone);
      if (!cleanUserPhone || !cleanInputPhone || cleanUserPhone !== cleanInputPhone) {
        return res.status(400).json({ success: false, detail: 'Phone number does not match our records.' });
      }

      return res.status(200).json({ success: true, message: 'Credentials verified.' });
    });
  } catch (error) {
    return res.status(500).json({ success: false, detail: error.message });
  }
};

export const resetForgotPassword = async (req, res) => {
  try {
    const { email, phone, newPassword } = req.body;
    if (!email || !phone || !newPassword) {
      return res.status(400).json({ success: false, detail: 'Email, phone number, and new password are required.' });
    }

    const hasSymbol = /[\W_]/.test(newPassword);
    const hasNumber = /\d/.test(newPassword);
    const hasUppercase = /[A-Z]/.test(newPassword);
    const hasLowercase = /[a-z]/.test(newPassword);
    const isLongEnough = newPassword.length >= 8;

    if (!hasSymbol || !hasNumber || !hasUppercase || !hasLowercase || !isLongEnough) {
      return res.status(400).json({
        success: false,
        detail: 'Password must be at least 8 characters long and include a symbol, number, uppercase and lowercase letters.'
      });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanInputPhone = normalizePhoneDigits(phone);

    const platformUser = await PlatformUser.findOne({ email: cleanEmail });
    if (platformUser) {
      const cleanUserPhone = normalizePhoneDigits(platformUser.phone);
      if (!cleanUserPhone || !cleanInputPhone || cleanUserPhone !== cleanInputPhone) {
        return res.status(400).json({ success: false, detail: 'Phone number verification failed.' });
      }
      const hashedPassword = await bcrypt.hash(newPassword, 10);
      platformUser.password = hashedPassword;
      platformUser.passwordHash = hashedPassword;
      await platformUser.save();
      return res.status(200).json({ success: true, message: 'Password updated successfully.' });
    }

    const lookup = await TenantUserLookup.findOne({ email: cleanEmail });
    const targetDb = lookup?.dbName || getDefaultPrimaryDbName();

    return await runWithTenant(targetDb, async () => {
      const user = await User.findOne({ email: cleanEmail });
      if (!user) {
        return res.status(404).json({ success: false, detail: 'User profile not found.' });
      }

      const cleanUserPhone = normalizePhoneDigits(user.phone);
      if (!cleanUserPhone || !cleanInputPhone || cleanUserPhone !== cleanInputPhone) {
        return res.status(400).json({ success: false, detail: 'Phone number verification failed.' });
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      user.password = hashedPassword;
      user.passwordHash = hashedPassword;
      await user.save();

      return res.status(200).json({ success: true, message: 'Password updated successfully.' });
    });
  } catch (error) {
    return res.status(500).json({ success: false, detail: error.message });
  }
};

export const googleLogin = async (req, res) => {
  try {
    const { credential, token: inputToken } = req.body || {};
    const idToken = credential || inputToken;

    if (!idToken) {
      return res.status(400).json({ success: false, detail: 'Google ID token credential is required.' });
    }

    let payload;
    try {
      if (process.env.GOOGLE_CLIENT_ID) {
        const ticket = await googleClient.verifyIdToken({
          idToken,
          audience: process.env.GOOGLE_CLIENT_ID
        });
        payload = ticket.getPayload();
      } else {
        const decoded = jwt.decode(idToken);
        if (decoded && decoded.email) {
          payload = decoded;
        } else {
          return res.status(400).json({ success: false, detail: 'Invalid Google token payload.' });
        }
      }
    } catch (verifyErr) {
      console.warn('Google token verification warning, attempting fallback decode:', verifyErr.message);
      const decoded = jwt.decode(idToken);
      if (decoded && decoded.email) {
        payload = decoded;
      } else {
        return res.status(400).json({ success: false, detail: 'Google token verification failed.' });
      }
    }

    const { email, name, sub: googleId, picture } = payload || {};
    if (!email) {
      return res.status(400).json({ success: false, detail: 'Google account does not provide an email address.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const secret = resolveJwtSecret();

    // 1. Check PlatformUser first (SuperAdmin)
    const platformUser = await PlatformUser.findOne({ email: cleanEmail });
    if (platformUser) {
      if (platformUser.status === 'blocked' || platformUser.status === 'inactive' || platformUser.isActive === false) {
        return res.status(403).json({ detail: 'Account is inactive or suspended. Please contact your administrator.' });
      }

      if (!platformUser.googleId) {
        platformUser.googleId = googleId;
        platformUser.isGoogleAuth = true;
      }
      if (picture && !platformUser.avatar) {
        platformUser.avatar = picture;
        platformUser.profile_image = picture;
      }
      platformUser.lastLogin = new Date();
      await platformUser.save();

      const authToken = jwt.sign(
        {
          id: platformUser._id,
          _id: platformUser._id,
          email: platformUser.email,
          role_id: '0',
          role: 'superadmin',
          isSuperAdmin: true
        },
        secret,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
      );

      await setSlidingSessionKey(platformUser._id);

      return res.json({
        success: true,
        message: 'Google login successful',
        token: authToken,
        subscription: null,
        user: {
          id: platformUser._id,
          _id: platformUser._id,
          name: platformUser.name,
          email: platformUser.email,
          phone: platformUser.phone || null,
          role: 'superadmin',
          role_id: '0',
          designation: 'Super Admin',
          profile_image: platformUser.profile_image || null,
          avatar: platformUser.avatar || null,
          department: 'Platform Administration',
          isActive: true,
          status: 'active',
          permissions: [],
          isSuperAdmin: true,
          createdAt: platformUser.createdAt,
          updatedAt: platformUser.updatedAt
        }
      });
    }

    // 2. Resolve TenantUserLookup or default org
    const lookup = await TenantUserLookup.findOne({ email: cleanEmail });
    const organization = lookup
      ? await Organization.findById(lookup.organizationId)
      : await resolveDefaultOrganization();

    if (!organization) {
      return res.status(403).json({ detail: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE });
    }

    return await runWithTenant(organization.dbName, async () => {
      let user = lookup
        ? (await User.findById(lookup.userId) || await User.findOne({ email: cleanEmail }))
        : await User.findOne({ email: cleanEmail });

      if (!user) {
        await assertCanAddStaff(organization._id, organization.dbName);
        user = new User({
          name: name || cleanEmail.split('@')[0],
          email: cleanEmail,
          phone: 'N/A',
          role: 'employee',
          role_id: '3',
          status: 'active',
          isActive: true,
          profile_image: picture || null,
          avatar: picture || null,
          googleId,
          isGoogleAuth: true
        });
        await user.save();
        await upsertTenantUserLookup(user, organization);
        console.log(`✨ Created new Google authenticated user account: ${user.email}`);
      } else {
        let updated = false;
        if (!user.googleId) {
          user.googleId = googleId;
          user.isGoogleAuth = true;
          updated = true;
        }
        if (picture && (!user.profile_image || !user.avatar)) {
          user.profile_image = user.profile_image || picture;
          user.avatar = user.avatar || picture;
          updated = true;
        }
        if (updated) await user.save();
        if (!lookup) await upsertTenantUserLookup(user, organization);
      }

      if (user.status === 'blocked' || user.status === 'inactive' || user.isActive === false) {
        return res.status(403).json({ detail: 'Account is inactive or suspended. Please contact your administrator.' });
      }

      const hrAdminUser = isHrOrAdminUser(user);
      const subState = await getOrganizationSubscriptionState(organization._id, { bypassCache: true });
      if (!subState.isActive) {
        const allowDirectPayment = true;
        const paymentSessionToken = issuePreAuthPaymentToken({
          userId: user._id,
          email: user.email,
          name: user.name,
          organizationId: organization._id,
          role: user.role,
          role_id: user.role_id
        });

        return res.status(403).json({
          success: false,
          code: 'SUBSCRIPTION_REQUIRED',
          reason: subState.reason,
          message: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
          detail: KOD_BRAND_SUBSCRIPTION_BLOCK_MESSAGE,
          canPayDirectly: allowDirectPayment,
          paymentSessionToken,
          organizationName: organization.name,
          setupFeePaid: Boolean(organization.setupFeePaid)
        });
      }

      const authToken = jwt.sign(
        {
          id: user._id,
          _id: user._id,
          email: user.email,
          role_id: user.role_id,
          role: user.role || 'employee',
          isSuperAdmin: false,
          organizationId: String(organization._id),
          tenantDb: organization.dbName,
          departmentId: user.departmentId || null
        },
        secret,
        { expiresIn: process.env.JWT_EXPIRE || '7d' }
      );

      await setSlidingSessionKey(user._id);
      user.lastLogin = new Date();
      await user.save();

      const subscriptionInfo = buildTenantSubscriptionResponse(subState, hrAdminUser);

      return res.json({
        success: true,
        message: 'Google login successful',
        token: authToken,
        organization: {
          id: organization._id,
          name: organization.name,
          slug: organization.slug
        },
        subscription: subscriptionInfo,
        user: {
          id: user._id,
          _id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone || null,
          role: user.role || 'employee',
          role_id: user.role_id,
          designation: user.designation,
          designationId: user.designationId || user.designation_id,
          reportingManager: user.reportingManager || null,
          salary: user.salary ?? 0,
          profile_image: user.profile_image || null,
          department: user.department || '',
          departmentId: user.departmentId || null,
          employeeId: user.employeeId || null,
          avatar: user.avatar || null,
          isActive: user.isActive ?? true,
          status: user.status || 'active',
          joining_date: user.joining_date,
          permissions: user.permissions || [],
          isSuperAdmin: false,
          organizationId: String(organization._id),
          organizationName: organization.name,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt
        }
      });
    });
  } catch (error) {
    console.error('Google Auth Controller Error:', error);
    return res.status(error.statusCode || 500).json({ detail: error.message || 'Internal server error during Google authentication.' });
  }
};
