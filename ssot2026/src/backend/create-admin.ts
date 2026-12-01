import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Pool, ClientConfig} from 'pg';
import type {AppSystem, AuthCredentialSystem} from './app-system.js';
import {createDatabasePool, databaseConfig as defaultDatabaseConfig} from './database.js';
import {initializeUsers, reportInitialization, type BootstrapCredentials, type BootstrapResult} from './bootstrap.js';

export type CreateAdminOptions = {
    pool?: Pool;
    databaseConfig?: ClientConfig;
    timezone?: string;
    credentials?: BootstrapCredentials;
};

export async function createAdmin<S extends AppSystem>(
    system: S & AuthCredentialSystem<S>,
    options: CreateAdminOptions = {},
): Promise<BootstrapResult> {
    const ownsPool = !options.pool;
    const pool = options.pool ?? createDatabasePool(
        system,
        options.databaseConfig ?? defaultDatabaseConfig,
        options.timezone ?? system.timezone,
    );
    try {
        const result = await initializeUsers(system, pool, options.credentials);
        reportInitialization(result);
        return result;
    } finally {
        if (ownsPool) await pool.end();
    }
}

function isMain(moduleUrl: string): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    const resolved = resolve(entry);
    const file = fileURLToPath(moduleUrl);
    return resolved === file || `${resolved}.js` === file;
}

if (isMain(import.meta.url)) {
    void import('./system.js')
        .then(({exampleSystem}) => createAdmin(exampleSystem))
        .catch(() => {
            console.error('No se pudo inicializar el primer usuario. Verificá AUTH_ADMIN_USERNAME, AUTH_ADMIN_PASSWORD (12–128 caracteres) y las migraciones.');
            process.exitCode = 1;
        });
}
