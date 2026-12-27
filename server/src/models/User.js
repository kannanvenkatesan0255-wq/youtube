/**
 * User Model
 * VidTube Platform Architecture - Phase 2 Authentication & Security
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { USER_ROLES } = require('../constants/appConstants');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      maxlength: [50, 'Name cannot exceed 50 characters']
    },
    username: {
      type: String,
      required: [true, 'Username is required'],
      unique: true,
      trim: true,
      lowercase: true,
      minlength: [3, 'Username must be at least 3 characters'],
      maxlength: [30, 'Username cannot exceed 30 characters'],
      match: [/^[a-zA-Z0-9_]+$/, 'Username can only contain alphanumeric characters and underscores'],
      index: true
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
      index: true
    },
    passwordHash: {
      type: String,
      required: function () {
        return this.authProvider !== 'google';
      },
      select: false
    },
    authProvider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
      index: true
    },
    googleId: {
      type: String,
      default: undefined
    },
    avatar: {
      type: String,
      default: ''
    },
    banner: {
      type: String,
      default: ''
    },
    role: {
      type: String,
      enum: Object.values(USER_ROLES),
      default: USER_ROLES.USER
    },
    isVerified: {
      type: Boolean,
      default: false
    },
    accountStatus: {
      type: String,
      enum: ['active', 'suspended', 'banned', 'deactivated'],
      default: 'active',
      index: true
    },
    suspensionReason: {
      type: String,
      default: ''
    },
    bannedAt: {
      type: Date,
      default: null
    },
    banReason: {
      type: String,
      default: ''
    },
    isEmailVerified: {
      type: Boolean,
      default: false
    },
    refreshToken: {
      type: String,
      select: false
    },
    passwordResetToken: {
      type: String,
      select: false
    },
    passwordResetExpires: {
      type: Date,
      select: false
    },
    channel: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Channel'
    },
    preferredLanguage: {
      type: String,
      default: 'en',
      trim: true,
      lowercase: true,
      maxlength: [10, 'Language code cannot exceed 10 characters']
    },
    publicLocation: {
      type: String,
      default: '',
      trim: true,
      maxlength: [80, 'Public location cannot exceed 80 characters']
    },
    showLocationPublicly: {
      type: Boolean,
      default: false
    },
    notificationPreferences: {
      commentReplies: { type: Boolean, default: true },
      commentMentions: { type: Boolean, default: true },
      commentLikes: { type: Boolean, default: true }
    },
    commentRestrictedUntil: {
      type: Date,
      default: null
    },
    commentRestrictionReason: {
      type: String,
      default: ''
    },
    warningCount: {
      type: Number,
      default: 0,
      min: 0
    },
    // Smart IST Theme Preferences
    themePreference: {
      type: String,
      enum: ['light', 'dark'],
      default: 'dark'
    },
    themeMode: {
      type: String,
      enum: ['auto', 'manual'],
      default: 'auto'
    },
    lastAutomaticThemeUpdate: {
      type: Date,
      default: null
    },
    // Verified Mobile Contact (Optional for SMS OTP fallback when SMS provider is configured)
    phoneNumber: {
      type: String,
      default: '',
      trim: true,
      maxlength: [24, 'Phone number cannot exceed 24 characters']
    },
    isPhoneVerified: {
      type: Boolean,
      default: false
    },
    preferredOtpChannel: {
      type: String,
      enum: ['email', 'sms'],
      default: 'email'
    },
    // Video Player Preferences
    autoplayNext: {
      type: Boolean,
      default: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (doc, ret) => {
        delete ret.passwordHash;
        delete ret.refreshToken;
        delete ret.passwordResetToken;
        delete ret.passwordResetExpires;
        delete ret.__v;
        return ret;
      }
    },
    toObject: { virtuals: true }
  }
);

userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: 'string' } } }
);

// Hash password before saving if modified and non-empty
userSchema.pre('save', async function (next) {
  if (!this.passwordHash || !this.isModified('passwordHash')) {
    return next();
  }
  try {
    const salt = await bcrypt.genSalt(10);
    this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Compare candidate password with stored bcrypt hash
userSchema.methods.isPasswordCorrect = async function (candidatePassword) {
  if (!this.passwordHash || !candidatePassword) {
    return false;
  }
  return await bcrypt.compare(candidatePassword, this.passwordHash);
};

// Generate and hash password reset token
userSchema.methods.createPasswordResetToken = function () {
  const resetToken = crypto.randomBytes(32).toString('hex');

  // Hash token for database storage
  this.passwordResetToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  // Token expires in 15 minutes
  this.passwordResetExpires = Date.now() + 15 * 60 * 1000;

  return resetToken;
};

const User = mongoose.models.User || mongoose.model('User', userSchema);
module.exports = User;
