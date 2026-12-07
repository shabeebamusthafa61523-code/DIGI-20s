import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const subscriptionHistorySchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
  action: {
    type: String,
    enum: ['created', 'activated', 'renewed', 'extended', 'suspended', 'unsuspended', 'expired', 'updated', 'payment_submitted', 'payment_captured', 'payment_rejected'],
    required: true
  },
  planCode: { type: String, default: '' },
  planName: { type: String, default: '' },
  billingCycle: { type: String, default: '' },
  amount: { type: Number, default: 0 },
  setupFee: { type: Number, default: 0 },
  paymentMethod: { type: String, default: '' },
  paymentReference: { type: String, default: '' },
  startDate: { type: Date, default: null },
  endDate: { type: Date, default: null },
  maxUsers: { type: Number, default: null },
  maxActiveClients: { type: Number, default: null },
  actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
  actorEmail: { type: String, default: '' },
  notes: { type: String, default: '' }
}, { timestamps: true });

subscriptionHistorySchema.index({ organizationId: 1, createdAt: -1 });

const SubscriptionHistory = createMasterModel('SubscriptionHistory', subscriptionHistorySchema);
export default SubscriptionHistory;
