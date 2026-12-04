export const SCHEMA_VERSION = 2;

export const REQUIRED_SUBJECT_COLUMNS = [
  'id',
  'name',
  'description',
  'root',
  'version',
  'stateJson',
  'sessionDurationMs',
  'timeProportion',
  'sessionProportion',
  'lambda',
  'excluded',
] as const;

export const REQUIRED_SESSION_COLUMNS = ['id', 'durationMs', 'subjectId', 'date'] as const;

export const INITIAL_MIGRATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT,
    description TEXT,
    root TEXT NOT NULL,
    version TEXT NOT NULL DEFAULT '1.0',
    stateJson TEXT NOT NULL DEFAULT '{}',
    sessionDurationMs INTEGER NOT NULL DEFAULT 60000,
    timeProportion REAL NOT NULL DEFAULT 0,
    sessionProportion REAL NOT NULL DEFAULT 0,
    lambda REAL NOT NULL DEFAULT 0.5,
    excluded INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    durationMs INTEGER NOT NULL,
    subjectId TEXT NOT NULL REFERENCES subjects(id),
    date INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
  );`,
  `CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,
];
