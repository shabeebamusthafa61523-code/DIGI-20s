import mongoose from 'mongoose';
import { createMasterModel } from '../../tenancy/tenantDb.js';

const paymentTransactionSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription', default: null },
  gateway: { type: String, enum: ['razorpay', 'razorpay_test', 'upi_bank_direct', 'manual'], required: true },
  paymentMethod: { type: String, default: '' },
  planCode: { type: String, enum: ['starter', 'growth', 'pro', 'custom'], required: true },
  planName: { type: String, required: true },
  billingCycle: { type: String, enum: ['monthly', '6_months', '12_months', 'custom'], default: 'monthly' },
  planAmount: { type: Number, required: true, min: 0 },
  setupFee: { type: Number, default: 0, min: 0 },
  totalAmount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: 'INR' },
  status: {
    type: String,
    enum: ['created', 'pending_verification', 'paid', 'failed', 'rejected'],
    default: 'created',
    index: true
  },
  orderId: { type: String, default: '', index: true },
  paymentId: { type: String, default: '' },
  signature: { type: String, default: '' },
  utrReference: { type: String, default: '', index: true },
  upiAppOrBank: { type: String, default: '' },
  payerName: { type: String, default: '' },
  payerEmail: { type: String, default: '' },
  payerUserId: { type: mongoose.Schema.Types.ObjectId, default: null },
  notes: { type: String, default: '' },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  verifiedAt: { type: Date, default: null },
  paidAt: { type: Date, default: null }
}, { timestamps: true });

paymentTransactionSchema.index({ organizationId: 1, createdAt: -1 });

const PaymentTransaction = createMasterModel('PaymentTransaction', paymentTransactionSchema);
export default PaymentTransaction;
