import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const platformUserSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, default: '' },
  password: { type: String },
  passwordHash: { type: String },
  role: { type: String, default: 'superadmin' },
  role_id: { type: String, default: '0' },
  isSuperAdmin: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true },
  status: { type: String, enum: ['active', 'inactive', 'blocked'], default: 'active' },
  avatar: { type: String, default: null },
  profile_image: { type: String, default: null },
  googleId: { type: String, default: null },
  isGoogleAuth: { type: Boolean, default: false },
  lastLogin: { type: Date, default: null },
  legacyPrimaryUserId: { type: mongoose.Schema.Types.ObjectId, default: null }
}, { timestamps: true });

const PlatformUser = createMasterModel('PlatformUser', platformUserSchema);
export default PlatformUser;
