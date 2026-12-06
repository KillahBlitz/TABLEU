import mongoose from 'mongoose';

const couponSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, match: /^[A-Z0-9]{6}$/ },
  kind: { type: String, enum: ['percent', 'fixed'], required: true },
  value: { type: Number, required: true, min: 0.01, max: 99 },
  maxUses: { type: Number, required: true, min: 1, max: 10000 },
  durationMonths: { type: Number, default: 1, min: 1, max: 120 },
  validFrom: Date,
  validUntil: Date,
  active: { type: Boolean, default: true },
  deletedAt: Date,
  reservations: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' }],
  usedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

export default mongoose.model('Coupon', couponSchema);
