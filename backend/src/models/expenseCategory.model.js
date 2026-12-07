import mongoose from 'mongoose';
import { createTenantModel } from '../tenancy/tenantDb.js';

const expenseCategorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  description: {
    type: String,
    default: ''
  },
  openingBalance: {
    type: Number,
    default: 0
  },
  isActive: {
    type: Boolean,
    default: true
  },
  isSystemDefault: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true,
  collection: 'expense_categories'
});

const ExpenseCategory = createTenantModel('ExpenseCategory', expenseCategorySchema);
export default ExpenseCategory;
