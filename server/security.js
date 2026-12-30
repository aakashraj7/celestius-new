import crypto from 'crypto';

const ALLOWED_ORIGINS = [
  'https://celestius.in',
  'https://www.celestius.in',
  ...(process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
];
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export const corsOptions = {
  // Requests without an Origin header (curl, Postman) are not browser cross-site calls.
  origin: (origin, callback) =>
    callback(null, !origin || ALLOWED_ORIGINS.includes(origin) || LOCAL_ORIGIN.test(origin)),
  methods: ['GET', 'POST'],
  allowedHeaders: ['Content-Type', 'x-admin-key'],
};

// Admin routes need the x-admin-key header. With no ADMIN_API_KEY set they stay locked.
export const requireAdmin = (req, res, next) => {
  const expected = process.env.ADMIN_API_KEY || '';
  if (expected.length < 24) {
    return res.status(503).json({ success: false, message: 'Admin access is not configured.' });
  }
  const digest = (value) => crypto.createHash('sha256').update(value).digest();
  if (!crypto.timingSafeEqual(digest(req.get('x-admin-key') || ''), digest(expected))) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  next();
};

// Public forms only send text, so objects (e.g. {"$ne": null}) and arrays are rejected.
export const textFieldsOnly = (req, res, next) => {
  const body = req.body;
  const valid =
    body && typeof body === 'object' && !Array.isArray(body) &&
    Object.values(body).every((v) => v === null || (typeof v === 'string' && v.length <= 5000));
  if (!valid) {
    return res.status(400).json({ success: false, message: 'Invalid request body.' });
  }
  next();
};

export const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
