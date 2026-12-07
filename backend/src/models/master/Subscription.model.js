import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const subscriptionSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  planCode: { type: String, enum: ['starter', 'growth', 'pro', 'custom'], required: true },
  planName: { type: String, required: true },
  billingCycle: { type: String, enum: ['monthly', '6_months', '12_months', 'custom'], default: 'monthly' },
  amount: { type: Number, required: true, min: 0 },
  setupFee: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'INR' },
  paymentMethod: { type: String, default: 'manual' },
  paymentReference: { type: String, default: '' },
  paymentOrderId: { type: String, default: '' },
  paymentId: { type: String, default: '' },
  paidAt: { type: Date, default: null },
  status: { type: String, enum: ['active', 'expired', 'suspended', 'cancelled', 'pending'], default: 'active', index: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true, index: true },
  maxUsers: { type: Number, default: null },
  maxActiveClients: { type: Number, default: null },
  lastWarningNotificationDayKey: { type: String, default: null },
  notes: { type: String, default: '' },
  activatedBy: { type: mongoose.Schema.Types.ObjectId, default: null }
}, { timestamps: true });

subscriptionSchema.index({ organizationId: 1, createdAt: -1 });
subscriptionSchema.index({ status: 1, endDate: 1 });

const Subscription = createMasterModel('Subscription', subscriptionSchema);
export default Subscription;
