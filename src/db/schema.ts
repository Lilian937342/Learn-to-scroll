import { relations, sql } from 'drizzle-orm';
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const subjectsTable = sqliteTable('subjects', {
  id: text('id').primaryKey(),

  // Metadata
  name: text('name'),
  description: text('description'),
  root: text('root').notNull(),
  version: text('version').notNull().default('1.0'),
  stateJson: text('stateJson').notNull().default('{}'),

  // Session Scheduler params
  sessionDurationMs: integer('sessionDurationMs').notNull().default(60000),
  timeProportion: real('timeProportion').notNull().default(0),
  sessionProportion: real('sessionProportion').notNull().default(0),
  lambda: real('lambda').notNull().default(0.5),
  excluded: integer('excluded').notNull().default(0),
});

export const sessionsTable = sqliteTable('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  durationMs: integer('durationMs').notNull(),
  subjectId: text('subjectId')
    .notNull()
    .references(() => subjectsTable.id),
  date: integer('date', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(CAST(strftime('%s','now') AS INTEGER) * 1000)`),
});

export const appStateTable = sqliteTable('app_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const subjectsRelations = relations(subjectsTable, ({ many }) => ({
  sessions: many(sessionsTable),
}));

export const sessionsRelations = relations(sessionsTable, ({ one }) => ({
  subject: one(subjectsTable, {
    fields: [sessionsTable.subjectId],
    references: [subjectsTable.id],
  }),
}));

export const schema = {
  appState: appStateTable,
  subjects: subjectsTable,
  sessions: sessionsTable,
  subjectsRelations,
  sessionsRelations,
};

export type SubjectRow = typeof subjectsTable.$inferSelect;
export type NewSubjectRow = typeof subjectsTable.$inferInsert;
export type SessionRow = typeof sessionsTable.$inferSelect;
export type NewSessionRow = typeof sessionsTable.$inferInsert;
export type AppStateRow = typeof appStateTable.$inferSelect;

