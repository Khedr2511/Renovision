const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const path = require('node:path');
const { rateLimit } = require('express-rate-limit');

const SqliteStore =
  require('better-sqlite3-session-store')(session);

const db = require('./database');

require('dotenv').config({
  path: path.join(__dirname, '.env'),
});

if (
  !process.env.SESSION_SECRET ||
  process.env.SESSION_SECRET.length < 32
) {
  throw new Error(
    'Add a SESSION_SECRET of at least 32 characters to backend/.env.'
  );
}

const allowedOrigins = (
  process.env.CLIENT_ORIGINS ||
  'http://localhost:5173,http://localhost:5174,http://localhost:5175'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};

const sessionMiddleware = session({
  name: 'renovision.sid',
  secret: process.env.SESSION_SECRET,

  store: new SqliteStore({
    client: db,
    expired: {
      clear: true,
      intervalMs: 15 * 60 * 1000,
    },
  }),

  resave: false,
  saveUninitialized: false,

  cookie: {
    ...cookieOptions,
    maxAge: 24 * 60 * 60 * 1000,
  },
});

const authRouter = express.Router();
const adminRouter = express.Router();

function checkOrigin(req, res, next) {
  res.set('Cache-Control', 'no-store');

  const origin = req.get('Origin');

  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({
      error: 'This website origin is not allowed.',
    });
  }

  next();
}

authRouter.use(checkOrigin);
adminRouter.use(checkOrigin);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,

  message: {
    error: 'Too many attempts. Try again in 15 minutes.',
  },
});

// Perform a password comparison even when the account is missing.
const dummyPasswordHash = bcrypt.hashSync(
  crypto.randomBytes(32).toString('hex'),
  12
);

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

function requireUser(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      error: 'Please log in first.',
    });
  }

  try {
    const user = db.prepare(`
      SELECT id, name, email, role
      FROM users
      WHERE id = ?
    `).get(req.session.userId);

    if (!user) {
      return res.status(401).json({
        error: 'Please log in again.',
      });
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({
      error: 'Administrator access is required.',
    });
  }

  next();
}

// Register an ordinary user account.
authRouter.post(
  '/register',
  authLimiter,
  async (req, res, next) => {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > 100 ||
      typeof email !== 'string' ||
      email.trim().length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof password !== 'string' ||
      password.length < 12 ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(400).json({
        error:
          'Enter a name, a valid email, and a password of at least 12 characters and at most 72 UTF-8 bytes.',
      });
    }

    try {
      const passwordHash = await bcrypt.hash(password, 12);

      const result = db.prepare(`
        INSERT INTO users (
          name,
          email,
          password_hash,
          role
        )
        VALUES (?, ?, ?, 'user')
      `).run(
        name.trim(),
        email.trim().toLowerCase(),
        passwordHash
      );

      const user = db.prepare(`
        SELECT id, name, email, role
        FROM users
        WHERE id = ?
      `).get(result.lastInsertRowid);

      res.status(201).json({
        message: 'Account created. You can now log in.',
        user,
      });
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({
          error: 'An account with this email already exists.',
        });
      }

      next(error);
    }
  }
);

// Log in and create a new session.
authRouter.post(
  '/login',
  authLimiter,
  async (req, res, next) => {
    const { email, password } = req.body || {};

    if (
      typeof email !== 'string' ||
      !email.trim() ||
      email.length > 254 ||
      typeof password !== 'string' ||
      !password ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(400).json({
        error: 'Enter your email and password.',
      });
    }

    try {
      const user = db.prepare(`
        SELECT id, name, email, password_hash, role
        FROM users
        WHERE email = ?
      `).get(email.trim().toLowerCase());

      const passwordMatches = await bcrypt.compare(
        password,
        user?.password_hash || dummyPasswordHash
      );

      if (!user || !passwordMatches) {
        return res.status(401).json({
          error: 'Incorrect email or password.',
        });
      }

      req.session.regenerate((error) => {
        if (error) return next(error);

        req.session.userId = user.id;

        req.session.save((saveError) => {
          if (saveError) return next(saveError);

          res.json({
            message: 'Logged in successfully.',
            user: publicUser(user),
          });
        });
      });
    } catch (error) {
      next(error);
    }
  }
);

// Return the currently logged-in user.
authRouter.get('/me', requireUser, (req, res) => {
  res.json({
    user: req.user,
  });
});

// End the login session.
authRouter.post('/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);

    res.clearCookie('renovision.sid', cookieOptions);

    res.json({
      message: 'Logged out successfully.',
    });
  });
});

// Only administrators can view the latest 100 accounts.
adminRouter.get(
  '/users',
  requireUser,
  requireAdmin,
  (req, res, next) => {
    try {
      const users = db.prepare(`
        SELECT id, name, email, role, created_at
        FROM users
        ORDER BY id DESC
        LIMIT 100
      `).all();

      res.json({ users });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = {
  authRouter,
  adminRouter,
  sessionMiddleware,
  allowedOrigins,
  requireUser,
  requireAdmin,
};