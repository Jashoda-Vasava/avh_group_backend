const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'stage-avh-secret';

/**
 * Verifies Bearer token from Authorization header.
 * Attaches decoded payload to req.user
 */
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.split(' ')[1] : '';
  const token =
    headerToken ||
    req.headers['x-access-token'] ||
    req.query?.token ||
    req.body?.token;

  if (!token || token === 'undefined' || token === 'null') {
    return res.status(401).json({ status: false, message: 'Authorization token required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { id, email_id, full_name, prectice_id, role, plane_start, plane_end }
    next();
  } catch (err) {
    return res.status(401).json({ status: false, message: 'Invalid or expired token' });
  }
};

const requireActivePlan = (req, res, next) => {
  if (req.user?.role === 'admin') return next();

  const rawEnd = req.user?.plane_end || req.user?.plan_end;
  if (!rawEnd) return next();

  const endDate = new Date(rawEnd);
  if (Number.isNaN(endDate.getTime())) return next();

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  endDate.setHours(0, 0, 0, 0);

  if (endDate < today) {
    return res.status(402).json({
      status: false,
      code: 'PLAN_EXPIRED',
      message: 'Your plan has expired. Please renew your plan to continue.',
    });
  }

  return next();
};

module.exports = authMiddleware;
module.exports.requireActivePlan = requireActivePlan;
