const mongoose = require('mongoose');

const ballSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
      ref: 'Match',
    },
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    innings: {
      type: Number,
      required: true,
      enum: [1, 2],
      default: 1,
    },
    over: {
      type: Number,
      required: true,
      min: 0,
    },
    ball: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    batsman: {
      type: String,
      required: true,
      trim: true,
    },
    bowler: {
      type: String,
      required: true,
      trim: true,
    },
    runs: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    extras: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    extraType: {
      type: String,
      enum: [null, 'wide', 'noball'],
      default: null,
    },
    totalRuns: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    isWicket: {
      type: Boolean,
      required: true,
      default: false,
    },
    isLegal: {
      type: Boolean,
      required: true,
      default: true,
    },
    commentary: {
      type: String,
      required: true,
      trim: true,
    },
    aiCommentaryGenerated: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

module.exports = mongoose.model('Ball', ballSchema);
