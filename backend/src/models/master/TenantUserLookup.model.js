import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const tenantUserLookupSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
  dbName: { type: String, required: true, trim: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, default: '' },
  role_id: { type: String, default: '3' },
  role: { type: String, default: 'employee' },
  department: { type: String, default: '' },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

tenantUserLookupSchema.index({ organizationId: 1, userId: 1 });

const TenantUserLookup = createMasterModel('TenantUserLookup', tenantUserLookupSchema);
export default TenantUserLookup;
