const jwt = require('jsonwebtoken');

const authenticateToken = (req, res, next) => {
  
  const authHeader = req.headers['authorization'];
  const bearerToken = authHeader && authHeader.split(' ')[1];
  const headerToken = req.headers['x-access-token'];
 
  const queryToken = process.env.NODE_ENV !== 'production' && req.query ? req.query.token : undefined;

  const token = bearerToken || headerToken || queryToken;

  if (!token) {
    return res.status(401).json({
      success: false,
      message:
        'Access token required. Provide `Authorization: Bearer <token>` header (or use `x-access-token` header / ?token= for local testing).',
    });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({
        success: false,
        message: 'Invalid or expired token',
      });
    }
    req.user = user;
    next();
  });
};

module.exports = { authenticateToken };
