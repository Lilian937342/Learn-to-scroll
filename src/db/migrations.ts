export const SCHEMA_VERSION = 1;

export const INITIAL_MIGRATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY NOT NULL,
    sequence INTEGER NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL,
    read_time TEXT NOT NULL,
    image_url TEXT,
    image_alt TEXT,
    accent_tone TEXT NOT NULL,
    mini_app_slug TEXT,
    mini_app_entry TEXT,
    mini_app_storage TEXT,
    mini_app_files_label TEXT,
    status TEXT NOT NULL DEFAULT 'queued',
    sorted_direction TEXT,
    sorted_at INTEGER,
    bridge_summary TEXT,
    bridge_state_json TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_cards_status_sequence ON cards (status, sequence);`,
  `CREATE INDEX IF NOT EXISTS idx_cards_sorted_direction_at ON cards (sorted_direction, sorted_at);`,
  `CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,
];
