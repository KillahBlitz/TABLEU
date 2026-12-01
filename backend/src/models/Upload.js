import mongoose from 'mongoose';

const uploadSchema = new mongoose.Schema({
  workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
  filename: { type: String, required: true, unique: true }
}, { timestamps: true });

export default mongoose.model('Upload', uploadSchema);
