const jwt = require('jsonwebtoken');
const User = require('../models/User');

const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401);
      return next(new Error('Not authorized: missing Bearer token'));
    }

    const token = authHeader.split(' ')[1];
    if (!token) {
      res.status(401);
      return next(new Error('Not authorized: token not provided'));
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      res.status(500);
      return next(new Error('Server authentication configuration error'));
    }

    const decoded = jwt.verify(token, secret);
    const user = await User.findById(decoded.id).select('-password');

    if (!user) {
      res.status(401);
      return next(new Error('Not authorized: user no longer exists'));
    }

    req.user = user;
    next();
  } catch (error) {
    res.status(401);
    return next(
      new Error(
        error.name === 'TokenExpiredError'
          ? 'Not authorized: token expired'
          : 'Not authorized: invalid token'
      )
    );
  }
};

module.exports = { protect };
