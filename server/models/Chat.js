const mongoose = require('mongoose');

const MAX_CHAT_LENGTH = 500;

const chatSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      ref: 'Match',
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: 'User',
      index: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: MAX_CHAT_LENGTH,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

chatSchema.index({ matchId: 1, createdAt: 1 });

module.exports = mongoose.model('Chat', chatSchema);
module.exports.MAX_CHAT_LENGTH = MAX_CHAT_LENGTH;
