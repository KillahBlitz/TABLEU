import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    password: {
      type: String,
      required: true
    },
    role: {
      type: String,
      enum: ['superAdmin', 'owner', 'member', 'admin', 'developer'],
      default: 'member'
    },
    tokenVersion: { type: Number, default: 0, select: false },
    disabled: { type: Boolean, default: false },
    jobRole: {
      type: String,
      default: 'member'
    },
    requiredHours: {
      type: Number,
      default: 40,
      min: 0
    },
    avatarColor: {
      type: String,
      default: '#00E5FF'
    }
  },
  {
    timestamps: true
  }
);

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) {
    return next();
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

userSchema.methods.toJSON = function () {
  const user = this.toObject();
  delete user.password;
  delete user.tokenVersion;
  return user;
};

const User = mongoose.model('User', userSchema);

export default User;
