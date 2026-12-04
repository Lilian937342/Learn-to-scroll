import {sql} from 'drizzle-orm';
import {integer, real, sqliteTable, text} from 'drizzle-orm/sqlite-core';


export const subjectsTable = sqliteTable("subjects", {
    id: text().primaryKey(),

    // Metadata
    name: text(),
    description: text(),
    root: text().notNull(),
    version: text().notNull().default("1.0"),
    stateJson: text().notNull().default("{}"),

    // Session Scheduler params
    sessionDurationMs: integer().notNull().default(60000),
    timeProportion: real().notNull().default(0),
    sessionProportion: real().notNull().default(0),
    lambda: real().notNull().default(0.5),
    excluded: integer().notNull().default(0),
})

export const sessionsTable = sqliteTable("sessions", {
    id: integer().primaryKey({autoIncrement: true}),
    durationMs: integer().notNull(),
    subjectId: text().notNull().references(() => subjectsTable.id),
    date: integer("date", {mode: "timestamp_ms"}).notNull().default(sql`(unixepoch('subsecond') * 1000)`),
})


export const appStateTable = sqliteTable('app_state', {
    key: text('key').primaryKey(),
    value: text('value').notNull(),
    updatedAt: integer('updated_at').notNull(),
});

export const schema = {
    appState: appStateTable,
    subjects: subjectsTable,
    sessions: sessionsTable
};

export type AppStateRow = typeof appStateTable.$inferSelect;
