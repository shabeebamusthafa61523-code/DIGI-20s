import mongoose from 'mongoose';
import { createTenantModel } from '../tenancy/tenantDb.js';

const counterSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  seq: { type: Number, default: 0 }
});

const Counter = createTenantModel('Counter', counterSchema);
export default Counter;
