/**
 * Translation Cache Model
 * Caches successful comment & reply translations keyed by text hash + target language
 */
const mongoose = require('mongoose');

const translationCacheSchema = new mongoose.Schema(
  {
    originalTextHash: {
      type: String,
      required: true,
      index: true
    },
    originalText: {
      type: String,
      required: true
    },
    sourceLanguage: {
      type: String,
      default: 'auto',
      lowercase: true,
      trim: true
    },
    targetLanguage: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true
    },
    translatedText: {
      type: String,
      required: true
    },
    provider: {
      type: String,
      required: true,
      trim: true
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 } // MongoDB TTL index for automatic expiration
    }
  },
  {
    timestamps: true
  }
);

translationCacheSchema.index(
  { originalTextHash: 1, sourceLanguage: 1, targetLanguage: 1 },
  { unique: true }
);

const TranslationCache =
  mongoose.models.TranslationCache ||
  mongoose.model('TranslationCache', translationCacheSchema);

module.exports = TranslationCache;
