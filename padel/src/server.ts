import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import express, {type Express} from 'express';
import type {Pool} from 'pg';
import {
    createApp,
    requireUser,
    startServer,
    type Authentication,
    type CreateAppOptions,
    type EntityName,
    type ExtraRoutes,
    type StartedServer,
    type StartServerOptions,
} from 'ssot2026';
import {databaseConfig} from './database.js';
import {readArgentinaClock, registerProcedureApi} from './procedures/index.js';
import {padelSystem, type PadelSystem} from './system.js';

export type StartPadelServerOptions = StartServerOptions;
export type CreatePadelAppOptions = CreateAppOptions;

export const FRONT_JUGADORES_MOUNT = '/jugadores';
const frontJugadoresDir = fileURLToPath(new URL('../front-jugadores', import.meta.url));
export const FRONT_CLUBES_MOUNT = '/clubes';
const frontClubesDir = fileURLToPath(new URL('../front-clubes', import.meta.url));

function registerFrontJugadores(app: Express, pool: Pool, auth: Authentication): void {
    app.get([FRONT_JUGADORES_MOUNT, `${FRONT_JUGADORES_MOUNT}/`], (_req, res) => {
        res.sendFile('index.html', {root: frontJugadoresDir});
    });
    app.get(`${FRONT_JUGADORES_MOUNT}/ventana`, requireUser(auth), async (_req, res) => {
        const {desde, hasta} = await readArgentinaClock(pool);
        res.setHeader('Cache-Control', 'no-store');
        res.json({desde, hasta});
    });
    app.use(`${FRONT_JUGADORES_MOUNT}/styles`, express.static(join(frontJugadoresDir, 'styles')));
    app.use(`${FRONT_JUGADORES_MOUNT}/dist`, express.static(join(frontJugadoresDir, 'dist')));
}

function registerFrontClubes(app: Express, pool: Pool, auth: Authentication): void {
    app.get([FRONT_CLUBES_MOUNT, `${FRONT_CLUBES_MOUNT}/`], (_req, res) => {
        res.sendFile('index.html', {root: frontClubesDir});
    });
    app.get(`${FRONT_CLUBES_MOUNT}/reloj`, requireUser(auth), async (_req, res) => {
        const clock = await readArgentinaClock(pool);
        res.setHeader('Cache-Control', 'no-store');
        res.json(clock);
    });
    app.use(`${FRONT_CLUBES_MOUNT}/styles`, express.static(join(frontClubesDir, 'styles')));
    app.use(`${FRONT_CLUBES_MOUNT}/dist`, express.static(join(frontClubesDir, 'dist')));
}

// Extensibility hook where downstream tickets (#22-#29) register procedures and static fronts.
export const registerPadelRoutes: ExtraRoutes = (app, pool, auth) => {
    registerProcedureApi(app, pool, auth);
    registerFrontJugadores(app, pool, auth);
    registerFrontClubes(app, pool, auth);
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
