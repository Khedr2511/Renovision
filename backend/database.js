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
`);

module.exports = db;