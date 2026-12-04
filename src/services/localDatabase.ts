import {Directory, Filesystem} from "@capacitor/filesystem";
import initSqlJs, {type Database as SqlJsDatabase, type SqlJsStatic} from "sql.js";
import sqlWasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

export function getSqlJs(): Promise<SqlJsStatic> {
    if (!sqlJsPromise) {
        sqlJsPromise = initSqlJs({
            locateFile: () => sqlWasmUrl,
        });
    }
    return sqlJsPromise;
}

function decodeBase64(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

export class LocalDatabase {
    database: SqlJsDatabase | null = null
    uri: { directory: Directory, path: string }

    constructor(uri: { directory: Directory, path: string }) {
        this.uri = uri
    }

    async load() {
        const {data} = await Filesystem.readFile({
            ...this.uri
        });
        const bytes = data instanceof Blob
            ? new Uint8Array(await data.arrayBuffer())
            : decodeBase64(data);
        const SQL = await getSqlJs();
        if(this.database) {
            this.database.close();
        }
        this.database = new SQL.Database(bytes);
    }

    async save() {
        if (!this.database) {
            return
        }
        await Filesystem.writeFile({
            ...this.uri,
            data: encodeBase64(this.database.export()),
            recursive: true,
        });
    }

    async execute(sql: string, params: any[], method: "run" | "get" | "all") {
        if(!this.database) return

        const values = params.map((value) => {
            if (value == null) return null;
            if (typeof value === 'boolean') return Number(value);
            if (typeof value === 'string' || typeof value === 'number' || value instanceof Uint8Array) {
                return value;
            }
            throw new TypeError(`Unsupported SQLite parameter: ${typeof value}`);
        });

        if (method === 'run') {
            this.database.run(sql, values);
            return { rows: [] };
        }

        const stmt = this.database.prepare(sql);
        try {
            stmt.bind(values);
            const rows: unknown[][] = [];
            while (stmt.step()) rows.push(stmt.get());

            return { rows: method === 'get' ? rows[0] : rows };
        } finally {
            stmt.free();
        }
    }
}
