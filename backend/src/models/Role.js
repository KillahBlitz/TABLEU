import mongoose from 'mongoose';

const roleSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', default: null },
    name: {
      type: String,
      required: true,
      trim: true
    },
    label: {
      type: String,
      required: true,
      trim: true
    },
    color: {
      type: String,
      default: '#00E5FF'
    },
    description: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

roleSchema.index({ workspaceId: 1, name: 1 }, { unique: true });

const Role = mongoose.model('Role', roleSchema);

export default Role;
