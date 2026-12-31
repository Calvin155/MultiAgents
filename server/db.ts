import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const DATA_DIR = process.env.DATA_DIR || path.join(import.meta.dirname, '..', 'data')
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })

export const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'))

/** Each entry upgrades the database by one version. Only ever add to the end. */
const UPGRADES = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
     created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
   );
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE records (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('preference', 'meal', 'workout')),
     date TEXT NOT NULL,
     title TEXT NOT NULL,
     details TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX records_by_user ON records (user_id, kind, date);`,
  `CREATE TABLE follows (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     topic TEXT NOT NULL,
     next_at INTEGER NOT NULL
   );
   CREATE TABLE research (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     follow_id INTEGER REFERENCES follows(id) ON DELETE SET NULL,
     topic TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'stopped')),
     stage TEXT NOT NULL DEFAULT 'Waiting to start',
     attempts INTEGER NOT NULL DEFAULT 0,
     report TEXT NOT NULL DEFAULT '',
     created_at INTEGER NOT NULL
   );
   CREATE INDEX research_by_user ON research (user_id, created_at);`,
  `CREATE TABLE tasks (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL,
     prompt TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed', 'stopped')),
     stage TEXT NOT NULL DEFAULT 'Waiting to start',
     attempts INTEGER NOT NULL DEFAULT 0,
     result TEXT NOT NULL DEFAULT '',
     extras TEXT NOT NULL DEFAULT '{}',
     research_id INTEGER REFERENCES research(id) ON DELETE SET NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX tasks_by_user ON tasks (user_id, id);`,
  `CREATE TABLE profiles (
     user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     about TEXT NOT NULL
   );
   CREATE TABLE saved (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     agent_id TEXT NOT NULL,
     question TEXT NOT NULL,
     answer TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX saved_by_user ON saved (user_id, id);`,
  `ALTER TABLE profiles ADD COLUMN learn INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE profiles ADD COLUMN checked_at INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE said (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     text TEXT NOT NULL
   );
   CREATE INDEX said_by_user ON said (user_id, id);
   CREATE TABLE suggestions (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     text TEXT NOT NULL,
     replaces TEXT NOT NULL,
     quote TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'added', 'dismissed'))
   );
   CREATE INDEX suggestions_by_user ON suggestions (user_id, id);`,
]

const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
for (let v = version; v < UPGRADES.length; v++) {
  db.exec(`BEGIN; ${UPGRADES[v]} PRAGMA user_version = ${v + 1}; COMMIT;`)
}
