import express, {type Express} from 'express';
import type {Server} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Pool, ClientConfig} from 'pg';
import type {AppSystem, AuthCredentialSystem, EntityName} from './app-system.js';
import {createDatabasePool, databaseConfig as defaultDatabaseConfig} from './database.js';
import {registerEntityApi} from './api.js';
import {apiErrorHandler} from './api-errors.js';
import {createAuthentication, registerAuthApi, type Authentication} from './auth.js';
import {initializeUsers, reportInitialization, type BootstrapCredentials} from './bootstrap.js';
import {registerEntityEvents} from './entity-events.js';
import {createValidatedPool} from './sql-validator.js';

export type ExtraRoutes = (app: Express, pool: Pool, auth: Authentication) => void;

export type CreateAppOptions = {
    pool: Pool;
    jwtSecret?: string;
    extraRoutes?: ExtraRoutes;
};

export type StartServerOptions = {
    port?: number;
    host?: string;
    pool?: Pool;
    databaseConfig?: ClientConfig;
    timezone?: string;
    jwtSecret?: string;
    initializeUsers?: boolean;
    adminCredentials?: BootstrapCredentials;
    extraRoutes?: ExtraRoutes;
};

export type StartedServer = {
    app: Express;
    server: Server;
    pool: Pool;
    auth: Authentication;
    port: number;
    close: () => Promise<void>;
};

export function createApp<S extends AppSystem>(
    system: S & AuthCredentialSystem<S>,
    options: CreateAppOptions,
): {app: Express; auth: Authentication; publish: (name: EntityName<S>) => void} {
    const app = express();
    const pool = createValidatedPool(system, options.pool);
    const auth = createAuthentication(system, pool, options.jwtSecret);
    const publish = registerEntityEvents(system, app, auth);
    registerAuthApi(system, app, pool, auth);
    registerEntityApi(system, app, pool, auth, publish);
    if (options.extraRoutes) options.extraRoutes(app, pool, auth);

    app.get('/health', async (_, res) => {
        await pool.query('SELECT 1');
        res.json({ok: true});
    });
    app.get('/menu', (_, res) => { res.redirect('/'); });
    app.use('/assets', express.static(fileURLToPath(new URL('../frontend', import.meta.url))));
    app.use(express.static(fileURLToPath(new URL('../../src/frontend/public', import.meta.url))));
    app.use(apiErrorHandler);
    return {app, auth, publish};
}

export async function startServer<S extends AppSystem>(
    system: S & AuthCredentialSystem<S>,
    options: StartServerOptions = {},
): Promise<StartedServer> {
    const ownsPool = !options.pool;
    const rawPool = options.pool ?? createDatabasePool(
        system,
        options.databaseConfig ?? defaultDatabaseConfig,
        options.timezone ?? system.timezone,
    );
    const pool = createValidatedPool(system, rawPool);
    try {
        const {app, auth} = createApp(system, {
            pool,
            ...(options.jwtSecret !== undefined ? {jwtSecret: options.jwtSecret} : {}),
            ...(options.extraRoutes !== undefined ? {extraRoutes: options.extraRoutes} : {}),
        });
        if (options.initializeUsers !== false) {
            reportInitialization(await initializeUsers(system, pool, options.adminCredentials));
        }
        const port = options.port ?? Number(process.env['PORT'] ?? 3001);
        const server = await new Promise<Server>((resolveServer, rejectServer) => {
            const onError = (error: Error) => { rejectServer(error); };
            const onListening = () => {
                listening.off('error', onError);
                resolveServer(listening);
            };
            const listening = options.host !== undefined
                ? app.listen(port, options.host, onListening)
                : app.listen(port, onListening);
            listening.once('error', onError);
        });
        const address = server.address();
        const boundPort = address && typeof address !== 'string' ? address.port : port;
        const close = async () => {
            server.closeAllConnections();
            await new Promise<void>((resolveClose, rejectClose) => {
                server.close(error => error ? rejectClose(error) : resolveClose());
            });
            if (ownsPool) await pool.end();
        };
        return {app, server, pool, auth, port: boundPort, close};
    } catch (error) {
        if (ownsPool) await pool.end();
        throw error;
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
        .then(({exampleSystem}) => startServer(exampleSystem))
        .then(started => {
            console.log(`SSOT2026 escuchando en http://localhost:${started.port}`);
        })
        .catch(() => {
            console.error('No se pudo inicializar la app. Verificá las migraciones y AUTH_ADMIN_USERNAME/AUTH_ADMIN_PASSWORD para el primer arranque.');
            process.exitCode = 1;
        });
}
