import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Express} from 'express';
import {
    createApp,
    startServer,
    type Authentication,
    type CreateAppOptions,
    type EntityName,
    type ExtraRoutes,
    type StartedServer,
    type StartServerOptions,
} from 'ssot2026';
import {databaseConfig} from './database.js';
import {registerProcedureApi} from './procedures/index.js';
import {padelSystem, type PadelSystem} from './system.js';

export type StartPadelServerOptions = StartServerOptions;
export type CreatePadelAppOptions = CreateAppOptions;

export const FRONT_SHARED_MOUNT = '/front-shared';
const frontSharedDir = fileURLToPath(new URL('../front-shared', import.meta.url));
export const FRONT_JUGADORES_MOUNT = '/jugadores';
const frontJugadoresDir = fileURLToPath(new URL('../front-jugadores', import.meta.url));
export const FRONT_CLUBES_MOUNT = '/clubes';
const frontClubesDir = fileURLToPath(new URL('../front-clubes', import.meta.url));

function registerFrontShared(app: Express): void {
    app.use(`${FRONT_SHARED_MOUNT}/dist`, express.static(join(frontSharedDir, 'dist')));
}

function registerFrontJugadores(app: Express): void {
    app.get([FRONT_JUGADORES_MOUNT, `${FRONT_JUGADORES_MOUNT}/`], (_req, res) => {
        res.sendFile('index.html', {root: frontJugadoresDir});
    });
    app.use(`${FRONT_JUGADORES_MOUNT}/styles`, express.static(join(frontJugadoresDir, 'styles')));
    app.use(`${FRONT_JUGADORES_MOUNT}/dist`, express.static(join(frontJugadoresDir, 'dist')));
}

function registerFrontClubes(app: Express): void {
    app.get([FRONT_CLUBES_MOUNT, `${FRONT_CLUBES_MOUNT}/`], (_req, res) => {
        res.sendFile('index.html', {root: frontClubesDir});
    });
    app.use(`${FRONT_CLUBES_MOUNT}/styles`, express.static(join(frontClubesDir, 'styles')));
    app.use(`${FRONT_CLUBES_MOUNT}/dist`, express.static(join(frontClubesDir, 'dist')));
}

// Extensibility hook where downstream tickets (#22-#29) register procedures and static fronts.
export const registerPadelRoutes: ExtraRoutes = (app, pool, auth) => {
    registerProcedureApi(app, pool, auth);
    registerFrontShared(app);
    registerFrontJugadores(app);
    registerFrontClubes(app);
};

function composeExtraRoutes(extraRoutes?: ExtraRoutes): ExtraRoutes {
    return (app, pool, auth) => {
        registerPadelRoutes(app, pool, auth);
        if (extraRoutes) extraRoutes(app, pool, auth);
    };
}

export function createPadelApp(
    options: CreatePadelAppOptions,
): {app: Express; auth: Authentication; publish: (name: EntityName<PadelSystem>) => void} {
    return createApp(padelSystem, {
        ...options,
        extraRoutes: composeExtraRoutes(options.extraRoutes),
    });
}

export async function startPadelServer(options: StartPadelServerOptions = {}): Promise<StartedServer> {
    return startServer(padelSystem, {
        databaseConfig,
        ...options,
        extraRoutes: composeExtraRoutes(options.extraRoutes),
    });
}

function isMain(moduleUrl: string): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    const resolved = resolve(entry);
    const file = fileURLToPath(moduleUrl);
    return resolved === file || `${resolved}.js` === file;
}

if (isMain(import.meta.url)) {
    void startPadelServer()
        .then(started => {
            console.log(`Pádel escuchando en http://localhost:${started.port}`);
            const shutdown = () => {
                void started.close().finally(() => {
                    process.exit(0);
                });
            };
            process.once('SIGTERM', shutdown);
            process.once('SIGINT', shutdown);
        })
        .catch(() => {
            console.error('No se pudo inicializar la app de pádel. Verificá las migraciones y AUTH_ADMIN_USERNAME/AUTH_ADMIN_PASSWORD para el primer arranque.');
            process.exitCode = 1;
        });
}
