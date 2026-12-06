import mongoose from 'mongoose';

const workspaceSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  admins: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  memberSettings: [{ _id: false, userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, jobRole: String, requiredHours: { type: Number, min: 0, max: 168 } }],
  status: { type: String, enum: ['active', 'pending', 'suspended', 'closed'], default: 'active' },
  accessType: { type: String, enum: ['free', 'subscription'], default: 'free' },
  trialUntil: Date,
  paidUntil: Date,
  billingSubscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subscription' },
  deleting: { type: Boolean, default: false }
}, { timestamps: true });

export default mongoose.model('Workspace', workspaceSchema);
