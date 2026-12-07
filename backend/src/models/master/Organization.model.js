import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const organizationSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
  dbName: { type: String, required: true, unique: true, trim: true },
  status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
  isDefault: { type: Boolean, default: false },
  primaryEmail: { type: String, lowercase: true, trim: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  setupFeePaid: { type: Boolean, default: false },
  setupFeePaidAmount: { type: Number, default: 0 },
  setupFeePaidAt: { type: Date, default: null },
  suspendedReason: { type: String, default: '' },
  suspendedAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'PlatformUser', default: null }
}, { timestamps: true });

const Organization = createMasterModel('Organization', organizationSchema);
export default Organization;
