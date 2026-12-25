const authorize = (...roles) => (req, res, next) => {
  if (!req.user) {
    res.status(401);
    return next(new Error('Not authorized: authentication required'));
  }

  if (!roles.includes(req.user.role)) {
    res.status(403);
    return next(new Error('Forbidden: insufficient permissions'));
  }

  next();
};

const requireAdmin = authorize('admin');

module.exports = { authorize, requireAdmin };
