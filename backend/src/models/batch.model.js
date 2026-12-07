import mongoose from 'mongoose';
import { createTenantModel } from '../tenancy/tenantDb.js';

const batchSchema = new mongoose.Schema({
  batchCode: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true
  },
  batchName: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  courseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
    required: true,
    index: true
  },
  instructorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },
  instructors: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  startDate: {
    type: Date
  },
  endDate: {
    type: Date
  },
  daysOfWeek: [{
    type: String
  }],
  startTime: {
    type: String,
    default: ''
  },
  endTime: {
    type: String,
    default: ''
  },
  timezone: {
    type: String,
    default: 'IST (UTC+5:30)'
  },
  capacity: {
    type: Number,
    default: 30
  },
  students: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  status: {
    type: String,
    enum: ['UPCOMING', 'ONGOING', 'COMPLETED', 'CANCELLED', 'INACTIVE'],
    default: 'UPCOMING',
    index: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

batchSchema.index({ courseId: 1, status: 1 });

const Batch = createTenantModel('Batch', batchSchema);

export default Batch;
