const mongoose = require('mongoose');

const ALLOWED_BUCKETS = ['0-5', '6-10', '11+'];

const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
      index: true,
    },
    matchId: {
      type: String,
      required: true,
      ref: 'Match',
      index: true,
    },
    innings: {
      type: Number,
      required: true,
      enum: [1, 2],
    },
    over: {
      type: Number,
      required: true,
      min: 0,
    },
    bucket: {
      type: String,
      required: true,
      enum: ALLOWED_BUCKETS,
    },
    actualRuns: {
      type: Number,
      default: null,
      min: 0,
    },
    actualBucket: {
      type: String,
      enum: [...ALLOWED_BUCKETS, null],
      default: null,
    },
    points: {
      type: Number,
      default: null,
      min: 0,
    },
    scored: {
      type: Boolean,
      default: false,
      index: true,
    },
    scoredAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Enforce one prediction per user per match, innings, and over at the database level
predictionSchema.index(
  { userId: 1, matchId: 1, innings: 1, over: 1 },
  { unique: true }
);

module.exports = mongoose.model('Prediction', predictionSchema);
module.exports.ALLOWED_BUCKETS = ALLOWED_BUCKETS;
