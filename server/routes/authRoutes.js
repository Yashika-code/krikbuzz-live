const express = require('express');
const { signup, login, getMe } = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { requireAdmin } = require('../middleware/adminMiddleware');

const router = express.Router();

router.post('/signup', signup);
router.post('/login', login);
router.get('/me', protect, getMe);
router.get('/admin-check', protect, requireAdmin, (req, res) => {
  res.status(200).json({ message: 'Admin access granted' });
});

module.exports = router;
