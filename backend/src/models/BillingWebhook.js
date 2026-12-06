import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  eventKey: { type: String, required: true, unique: true },
  topic: { type: String, required: true },
  resourceId: { type: String, required: true },
  state: { type: String, enum: ['pending', 'done'], default: 'pending' },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now, index: true },
  lockUntil: Date,
  lockToken: String,
  lastError: String,
  completedAt: Date
}, { timestamps: true });
schema.index({ completedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
export default mongoose.model('BillingWebhook', schema);
