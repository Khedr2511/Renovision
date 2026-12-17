// Saved room designs: one per user account, stored in the database so each
// user has their own design (and sees it on any device they log in from).

const express = require('express');

const db = require('./database');
const { requireUser } = require('./auth');

db.exec(`
  CREATE TABLE IF NOT EXISTS designs (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const MAX_DESIGN_BYTES = 512 * 1024;

const designRouter = express.Router();

designRouter.use(express.json({ limit: '600kb' }));
designRouter.use(requireUser);

// The logged-in user's saved design, or null for a new user.
designRouter.get('/', (req, res, next) => {
  try {
    const row = db
      .prepare('SELECT data, updated_at FROM designs WHERE user_id = ?')
      .get(req.user.id);

    res.json({
      userId: req.user.id,
      design: row ? JSON.parse(row.data) : null,
      updatedAt: row?.updated_at ?? null,
    });
  } catch (error) {
    next(error);
  }
});

// Save (or replace) the logged-in user's design.
designRouter.put('/', (req, res, next) => {
  const design = req.body?.design;

  if (
    !design ||
    typeof design !== 'object' ||
    Array.isArray(design) ||
    design.version !== 1 ||
    typeof design.type !== 'string' ||
    !Array.isArray(design.pieces)
  ) {
    return res.status(400).json({ error: 'Invalid design.' });
  }

  const data = JSON.stringify(design);

  if (Buffer.byteLength(data, 'utf8') > MAX_DESIGN_BYTES) {
    return res.status(413).json({ error: 'The design is too large to save.' });
  }

  try {
    db.prepare(`
      INSERT INTO designs (user_id, data, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        data = excluded.data,
        updated_at = CURRENT_TIMESTAMP
    `).run(req.user.id, data);

    res.json({ message: 'Design saved.' });
  } catch (error) {
    next(error);
  }
});

// Delete the logged-in user's design.
designRouter.delete('/', (req, res, next) => {
  try {
    db.prepare('DELETE FROM designs WHERE user_id = ?').run(req.user.id);
    res.json({ message: 'Design deleted.' });
  } catch (error) {
    next(error);
  }
});

module.exports = { designRouter };
