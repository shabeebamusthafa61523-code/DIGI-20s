import mongoose from 'mongoose';
import { createTenantModel } from '../tenancy/tenantDb.js';

const designationSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    unique: true
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, { timestamps: true });

const Designation = createTenantModel('Designation', designationSchema);
export default Designation;
