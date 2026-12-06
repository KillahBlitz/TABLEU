import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema({
  invoiceId: { type: String, required: true },
  paymentId: { type: String, required: true },
  cycle: { type: Number, required: true },
  anchorDay: Number,
  amountCents: { type: Number, required: true },
  status: { type: String, required: true },
  paidAt: { type: Date, required: true },
  periodStart: { type: Date, required: true },
  periodEnd: { type: Date, required: true },
  providerUpdatedAt: Date,
  verifiedAt: Date
}, { _id: false });
const couponSnapshot = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon' },
  code: String, kind: String, value: Number, durationMonths: Number
}, { _id: false });
const subscriptionSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
  renewalOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
  renewalKey: { type: String, unique: true, sparse: true },
  previousPaidUntil: Date,
  workspaceActivatedAt: Date,
  removalKind: { type: String, enum: ['purchase', 'workspace'] },
  removalRequestedAt: Date,
  removedAt: Date,
  workspaceName: { type: String, required: true },
  requestId: { type: String, required: true },
  plan: { type: String, enum: ['monthly', 'annual'], required: true },
  currency: { type: String, default: 'MXN', enum: ['MXN'] },
  status: { type: String, enum: ['pending', 'authorized', 'paused', 'cancelled', 'past_due', 'review'], default: 'pending' },
  environment: { type: String, enum: ['sandbox', 'production'], required: true },
  providerId: { type: String, unique: true, sparse: true },
  providerCollectorId: String,
  providerPayerId: String,
  providerStatus: String,
  checkoutUrl: String,
  creationAttemptedAt: Date,
  creationErrorCode: String,
  creationRejectedAt: Date,
  payerEmail: { type: String, required: true },
  coupon: couponSnapshot,
  payments: [paymentSchema],
  paidCycles: { type: Number, default: 0 },
  paidUntil: Date,
  nextAmountCents: { type: Number, required: true },
  providerAmountCents: Number,
  nextPaymentAt: Date,
  resumeAt: Date,
  desiredStatus: { type: String, enum: ['authorized', 'paused', 'canceled'] },
  nextReconcileAt: { type: Date, default: Date.now, index: true },
  lastError: String,
  lockUntil: Date,
  lockToken: String,
  checkoutExpiresAt: { type: Date, required: true }
}, { timestamps: true });
subscriptionSchema.index({ ownerId: 1, requestId: 1 }, { unique: true });
subscriptionSchema.index({ workspaceId: 1 }, { name: 'workspace_subscriptions' });
subscriptionSchema.index({ 'payments.paymentId': 1 }, { unique: true, sparse: true });
export default mongoose.model('Subscription', subscriptionSchema);
