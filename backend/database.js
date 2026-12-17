const Database = require('better-sqlite3');
const path = require('node:path');
const fs = require('node:fs');

const dataDirectory = path.join(__dirname, 'data');

fs.mkdirSync(dataDirectory, { recursive: true });

const databasePath = path.join(
  dataDirectory,
  'renovision.db'
);

const db = new Database(databasePath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    name TEXT NOT NULL
      CHECK (length(trim(name)) BETWEEN 1 AND 100),

    email TEXT NOT NULL COLLATE NOCASE UNIQUE,

    password_hash TEXT NOT NULL,

    role TEXT NOT NULL DEFAULT 'user'
      CHECK (role IN ('user', 'admin')),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS renovation_plans (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    room_type TEXT NOT NULL,
    length REAL NOT NULL CHECK(length > 0),
    width REAL NOT NULL CHECK(width > 0),
    room_condition TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    preferred_style TEXT NOT NULL DEFAULT '',
    budget REAL CHECK(budget IS NULL OR budget >= 0),
    generated_plan TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS renovation_plans_owner
    ON renovation_plans(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS renovation_images (
    plan_id TEXT NOT NULL REFERENCES renovation_plans(id) ON DELETE CASCADE,
    concept_index INTEGER NOT NULL CHECK(concept_index IN (0, 1)),
    mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
    image_data BLOB NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(plan_id, concept_index)
  );
`);

module.exports = db;