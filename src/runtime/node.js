import Redis from 'ioredis';
import { createFileAssetFetcher } from '../adapters/assets/fileAssetFetcher.js';
import { UpstashKVAdapter } from '../adapters/kv/upstashKv.js';
import { MemoryKVAdapter } from '../adapters/kv/memoryKv.js';
import { RedisKVAdapter } from '../adapters/kv/redisKv.js';
import { SqliteKVAdapter } from '../adapters/kv/sqliteKv.js';

export function createNodeRuntime(env = process.env) {
    const kv = resolveKv(env);
    if (!env.SUBLINK_QUIET) {
        console.info('[sublink] storage:', describeKv(kv));
    }
    return {
        kv: kv,
        assetFetcher: createFileAssetFetcher(env.STATIC_DIR || 'public'),
        logger: console,
        config: {
            configTtlSeconds: parseNumber(env.CONFIG_TTL_SECONDS) ?? undefined,
            shortLinkTtlSeconds: parseNumber(env.SHORT_LINK_TTL_SECONDS) || null
        }
    };
}

// Storage selection is the first thing to check when an operator hits an auth
// or persistence problem, so say it out loud instead of failing silently.
function describeKv(adapter) {
    if (!adapter) return 'none (short links and stored configs are disabled)';
    const name = adapter.constructor && adapter.constructor.name ? adapter.constructor.name : 'unknown';
    if (name === 'SqliteKVAdapter' && adapter.path) return 'sqlite (' + adapter.path + ')';
    if (name === 'RedisKVAdapter') return 'redis';
    if (name === 'UpstashKVAdapter') return 'upstash';
    return name;
}

function resolveKv(env) {
    // Explicit wins: a deployment that sets SQLITE_PATH wants a file, not a
    // network hop, even if REDIS_* happens to be present in the environment.
    const sqliteAdapter = createSqliteAdapter(env);
    if (sqliteAdapter) {
        return sqliteAdapter;
    }
    const redisAdapter = createRedisAdapter(env);
    if (redisAdapter) {
        return redisAdapter;
    }
    if (env.KV_REST_API_URL && env.KV_REST_API_TOKEN) {
        return new UpstashKVAdapter({
            url: env.KV_REST_API_URL,
            token: env.KV_REST_API_TOKEN
        });
    }
    if (env.DISABLE_MEMORY_KV === 'true') {
        return null;
    }
    return new MemoryKVAdapter();
}

function createSqliteAdapter(env) {
    const explicit = env.SQLITE_PATH;
    const byFlag = String(env.STORAGE || '').toLowerCase() === 'sqlite';
    if (!explicit && !byFlag) return null;
    return new SqliteKVAdapter({
        path: explicit || env.SQLITE_DEFAULT_PATH || 'data/sublink.db',
        table: env.SQLITE_TABLE || 'kv'
    });
}

function createRedisAdapter(env) {
    const connection = buildRedisConnection(env);
    if (!connection) {
        return null;
    }
    const client = connection.url
        ? new Redis(connection.url, connection.options)
        : new Redis(connection.options);
    return new RedisKVAdapter({
        client,
        prefix: connection.prefix,
        manageConnection: true
    });
}

function buildRedisConnection(env) {
    const prefix = env.REDIS_KEY_PREFIX || undefined;
    const commonOptions = buildCommonRedisOptions(env);
    if (env.REDIS_URL) {
        return {
            url: env.REDIS_URL,
            prefix,
            options: commonOptions
        };
    }
    if (env.REDIS_HOST && env.REDIS_PORT) {
        return {
            prefix,
            options: {
                ...commonOptions,
                host: env.REDIS_HOST,
                port: Number(env.REDIS_PORT)
            }
        };
    }
    return null;
}

function buildCommonRedisOptions(env) {
    const options = {};
    if (env.REDIS_USERNAME) {
        options.username = env.REDIS_USERNAME;
    }
    if (env.REDIS_PASSWORD) {
        options.password = env.REDIS_PASSWORD;
    }
    if (env.REDIS_TLS === 'true') {
        options.tls = {};
    }
    return options;
}

function parseNumber(value) {
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}
