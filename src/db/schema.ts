import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const subjectsTable = sqliteTable(
  'subjects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    rootPath: text('root_path').notNull(),
    dbPath: text('db_path').notNull(),
    algorithmPath: text('algorithm_path').notNull(),
    metadataJson: text('metadata_json').notNull(),
    stateJson: text('state_json').notNull(),
    excluded: integer('excluded').notNull().default(0),
    proportion: real('proportion').notNull().default(1),
    cardCount: integer('card_count').notNull().default(0),
    importedAt: integer('imported_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_subjects_excluded_imported').on(table.excluded, table.importedAt)],
);

export const cardsTable = sqliteTable(
  'cards',
  {
    id: text('id').primaryKey(),
    sequence: integer('sequence').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    category: text('category').notNull(),
    source: text('source').notNull(),
    readTime: text('read_time').notNull(),
    imageUrl: text('image_url'),
    imageAlt: text('image_alt'),
    accentTone: text('accent_tone').notNull(),
    miniAppSlug: text('mini_app_slug'),
    miniAppEntry: text('mini_app_entry'),
    miniAppStorage: text('mini_app_storage'),
    miniAppFilesLabel: text('mini_app_files_label'),
    status: text('status').notNull().default('queued'),
    sortedDirection: text('sorted_direction'),
    sortedAt: integer('sorted_at'),
    bridgeSummary: text('bridge_summary'),
    bridgeStateJson: text('bridge_state_json'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_cards_status_sequence').on(table.status, table.sequence),
    index('idx_cards_sorted_direction_at').on(table.sortedDirection, table.sortedAt),
  ],
);

export const appStateTable = sqliteTable('app_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const schema = {
  subjects: subjectsTable,
  cards: cardsTable,
  appState: appStateTable,
};

export type SubjectRow = typeof subjectsTable.$inferSelect;
export type NewSubjectRow = typeof subjectsTable.$inferInsert;
export type CardRow = typeof cardsTable.$inferSelect;
export type NewCardRow = typeof cardsTable.$inferInsert;
export type AppStateRow = typeof appStateTable.$inferSelect;
