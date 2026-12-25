const mongoose = require('mongoose');

const matchSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    teamA: {
      type: String,
      required: true,
      trim: true,
    },
    teamB: {
      type: String,
      required: true,
      trim: true,
    },
    venue: {
      type: String,
      default: 'Krikbuzz Stadium',
    },
    oversLimit: {
      type: Number,
      default: 20,
      min: 1,
    },
    status: {
      type: String,
      enum: ['upcoming', 'live', 'completed'],
      default: 'live',
    },
    teamAPlayers: {
      type: [String],
      default: [],
    },
    teamBPlayers: {
      type: [String],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Match', matchSchema);
