const User = require('../models/User');
const generateToken = require('../utils/generateToken');

const EMAIL_REGEX = /^\S+@\S+\.\S+$/;

const formatUserResponse = (user) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  role: user.role,
});

// @desc    Register a new fan user
// @route   POST /api/auth/signup
// @access  Public
const signup = async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      res.status(400);
      return next(new Error('Name is required and must be at least 2 characters'));
    }

    if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
      res.status(400);
      return next(new Error('A valid email address is required'));
    }

    if (!password || typeof password !== 'string' || password.length < 6) {
      res.status(400);
      return next(new Error('Password is required and must be at least 6 characters'));
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      res.status(409);
      return next(new Error('An account with this email already exists'));
    }

    // Public signup always assigns the 'fan' role (never trusts client role input)
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password,
      role: 'fan',
    });

    const token = generateToken(user);

    return res.status(201).json({
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    if (error.code === 11000) {
      res.status(409);
      return next(new Error('An account with this email already exists'));
    }
    if (error.name === 'ValidationError') {
      res.status(400);
      return next(new Error(Object.values(error.errors).map((e) => e.message).join(', ')));
    }
    return next(error);
  }
};

// @desc    Authenticate user and return JWT
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};

    if (!email || typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
      res.status(400);
      return next(new Error('A valid email address is required'));
    }

    if (!password || typeof password !== 'string') {
      res.status(400);
      return next(new Error('Password is required'));
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user || !(await user.matchPassword(password))) {
      res.status(401);
      return next(new Error('Invalid email or password'));
    }

    const token = generateToken(user);

    return res.status(200).json({
      token,
      user: formatUserResponse(user),
    });
  } catch (error) {
    return next(error);
  }
};

// @desc    Get current authenticated user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.status(200).json({
    user: formatUserResponse(req.user),
  });
};

module.exports = { signup, login, getMe };
