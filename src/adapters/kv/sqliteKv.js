/**
 * SQLite-backed KV store for self-hosted deployments.
 *
 * Node 22 ships `node:sqlite`, so a single file can replace the Redis
 * dependency without pulling a native module into the image. The module is
 * still marked experimental upstream, which is why the import is lazy and the
 * failure path explains what to do instead of surfacing a raw resolution error.
 */
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export class SqliteKVAdapter {
    constructor(options = {}) {
        if (!options.path) {
            throw new Error('SqliteKVAdapter requires a database path');
        }
        this.path = resolve(options.path);
        this.table = sanitizeIdentifier(options.table || 'kv');
        this.db = null;
        this.opening = null;
    }

    async ensureDb() {
        if (this.db) return this.db;
        if (!this.opening) {
            this.opening = this.open();
        }
        return this.opening;
    }

    async open() {
        let sqlite;
        try {
            sqlite = await import('node:sqlite');
        } catch (cause) {
            throw new Error('node:sqlite is unavailable; SQLite storage needs Node 22.5 or newer (drop SQLITE_PATH to fall back to Redis or memory)');
        }
        mkdirSync(dirname(this.path), { recursive: true });
        const db = new sqlite.DatabaseSync(this.path);
        // WAL keeps readers from blocking the single writer and survives restarts.
        db.exec('PRAGMA journal_mode = WAL');
        db.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)`);
        this.db = db;
        return db;
    }

    async get(key) {
        const db = await this.ensureDb();
        const row = db.prepare(`SELECT value, expires_at FROM ${this.table} WHERE key = ?`).get(key);
        if (!row) return null;
        if (row.expires_at !== null && row.expires_at <= Date.now()) {
            db.prepare(`DELETE FROM ${this.table} WHERE key = ?`).run(key);
            return null;
        }
        return row.value;
    }

    async put(key, value, options = {}) {
        const db = await this.ensureDb();
        const ttl = Number(options.expirationTtl);
        const expiresAt = Number.isFinite(ttl) && ttl > 0 ? Date.now() + ttl * 1000 : null;
        db.prepare(`INSERT INTO ${this.table} (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`)
            .run(key, String(value), expiresAt);
        // Cheap sweep on write: the table only holds short links and configs, so
        // a full scan here costs less than running a separate maintenance job.
        db.prepare(`DELETE FROM ${this.table} WHERE expires_at IS NOT NULL AND expires_at <= ?`).run(Date.now());
    }

    async delete(key) {
        const db = await this.ensureDb();
        db.prepare(`DELETE FROM ${this.table} WHERE key = ?`).run(key);
    }

    async disconnect() {
        if (this.db) {
            try { this.db.close(); } catch (error) { /* already closed */ }
            this.db = null;
            this.opening = null;
        }
    }
}

function sanitizeIdentifier(value) {
    const cleaned = String(value).replace(/[^A-Za-z0-9_]/g, '');
    return cleaned || 'kv';
}
