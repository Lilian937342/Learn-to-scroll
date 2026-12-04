import {drizzle} from 'drizzle-orm/sqlite-proxy';
import {INITIAL_MIGRATION_STATEMENTS} from '@/db/migrations';
import {defineRelations} from "drizzle-orm";
import {schema} from '@/db/schema';
import {
    executeDdlStatements,
    executeProxyQuery,
    getDatabaseRuntimeInfo,
    openSqliteAdapter,
    type DatabaseRuntimeInfo,
} from '@/db/sqliteAdapter';

const relations = defineRelations(schema, ({many, one, subjects, sessions}) => ({
    subjects: {
        sessions: many.sessions({
            from: subjects.id,
            to: sessions.subjectId,
        }),
    },
    sessions: {
        subject: one.subjects({
            from: sessions.subjectId,
            to: subjects.id,
            optional: false,
        }),
    },
}));


export const db = drizzle({
        get: async (sql, params, rowMode) =>
            (await executeProxyQuery(sql, params, "get", rowMode)).rows as any,
        run: async (sql, params) =>
            (await executeProxyQuery(sql, params, "run")).rows,
        all: async (sql, params, rowMode) =>
            (await executeProxyQuery(sql, params, "all", rowMode)).rows as any,
    },
    {relations},
);

let migrated = false;
let bootstrapPromise: Promise<void> | null = null;

export async function initDatabase(): Promise<void> {
    if (migrated) return;
    if (bootstrapPromise) return bootstrapPromise;

    bootstrapPromise = (async () => {
        await openSqliteAdapter();
        await executeDdlStatements(INITIAL_MIGRATION_STATEMENTS);
        migrated = true;
    })();

    try {
        await bootstrapPromise;
    } catch (error) {
        bootstrapPromise = null;
        throw error;
    }
}

export function getDatabaseStatus(): DatabaseRuntimeInfo {
    return getDatabaseRuntimeInfo();
}
