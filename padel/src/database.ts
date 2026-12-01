import pg, {type ClientConfig, type CustomTypesConfig, type Pool} from 'pg';
import type {DatabaseSettings} from '@system-definition/postgres-migrations/database';
import {createDatabasePool} from 'ssot2026/database';
import {PADEL_TIMEZONE} from './system.js';
import {normalizeSqlTime} from './types.js';

const url = process.env['DATABASE_URL'] ? new URL(process.env['DATABASE_URL']) : undefined;

export const padelPgTypes: CustomTypesConfig = {
    getTypeParser(id, format) {
        if (format !== 'binary') {
            if (id === pg.types.builtins.DATE) return (value: string) => value;
            if (id === pg.types.builtins.TIME) return (value: string) => String(normalizeSqlTime(value));
        }
        return pg.types.getTypeParser(id, format);
    },
};

export const databaseSettings = {
    database: {
        host: url?.hostname || process.env['PGHOST'] || '127.0.0.1',
        port: Number(url?.port || process.env['PGPORT'] || (url ? 5432 : 5433)),
        database: (url && decodeURIComponent(url.pathname.slice(1))) || process.env['PGDATABASE'] || 'padel',
        schema: 'ssot',
        connectionTimeoutMillis: 5000,
    },
    initialUser: {
        user: process.env['POSTGRES_USER'] || 'ssot2026',
        password: process.env['POSTGRES_PASSWORD'],
    },
    owner: {
        user: process.env['MIGRATION_PGUSER'] || 'ssot2026_owner',
        password: process.env['MIGRATION_PGPASSWORD'],
    },
    appUser: {
        user: (url && decodeURIComponent(url.username)) || process.env['PGUSER'] || 'ssot2026_user',
        password: process.env['PGPASSWORD'],
        ...(process.env['DATABASE_URL'] ? {connectionString: process.env['DATABASE_URL']} : {}),
    },
} satisfies DatabaseSettings;

export const databaseConfig: ClientConfig = {
    ...databaseSettings.database,
    ...databaseSettings.appUser,
    types: padelPgTypes,
};

export function createPadelPool(
    config: ClientConfig = databaseConfig,
    timezone: string = PADEL_TIMEZONE,
): Pool {
    const withTypes: ClientConfig = config.types ? config : {...config, types: padelPgTypes};
    return createDatabasePool({timezone}, withTypes, timezone);
}
