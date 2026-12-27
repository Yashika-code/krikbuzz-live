const mongoose = require('mongoose');

const VALID_BUCKETS = ['0-5', '6-10', '11+'];

const predictionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    matchId: {
      type: String,
      ref: 'Match',
      required: true,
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
      enum: VALID_BUCKETS,
    },
    actualRuns: {
      type: Number,
      default: null,
    },
    actualBucket: {
      type: String,
      enum: [null, ...VALID_BUCKETS],
      default: null,
    },
    points: {
      type: Number,
      default: 0,
      min: 0,
    },
    scored: {
      type: Boolean,
      default: false,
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

predictionSchema.index(
  { userId: 1, matchId: 1, innings: 1, over: 1 },
  { unique: true }
);

module.exports = mongoose.model('Prediction', predictionSchema);
module.exports.VALID_BUCKETS = VALID_BUCKETS;
