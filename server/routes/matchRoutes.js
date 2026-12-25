const express = require('express');
const {
  getMatches,
  getMatchBalls,
  simulateBall,
  createPrediction,
  getLeaderboard,
  chatRateLimiter,
  postChatMessage,
  askMatch,
} = require('../controllers/matchController');
const { protect } = require('../middleware/authMiddleware');
const { requireAdmin } = require('../middleware/adminMiddleware');

const router = express.Router();

router.get('/', getMatches);
router.get('/:id/balls', getMatchBalls);
router.get('/:id/leaderboard', getLeaderboard);
router.post('/:id/predictions', protect, createPrediction);
router.post('/:id/chat', protect, chatRateLimiter, postChatMessage);
router.post('/:id/ask', protect, askMatch);
router.post('/:id/simulate', protect, requireAdmin, simulateBall);

module.exports = router;
