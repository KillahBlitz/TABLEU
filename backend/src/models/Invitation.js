import mongoose from 'mongoose';

export default mongoose.model('Invitation', new mongoose.Schema({
  workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  codeHash: { type: String, required: true, unique: true, select: false },
  maxUses: { type: Number, required: true, min: 1, max: 1000 },
  uses: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  expiresAt: { type: Date, required: true }
}, { timestamps: true }));
