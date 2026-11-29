import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Express} from 'express';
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
import {padelSystem, type PadelSystem} from './system.js';

export type StartPadelServerOptions = StartServerOptions;
export type CreatePadelAppOptions = CreateAppOptions;

// Extensibility hook where downstream tickets (#22-#29) register procedures and static fronts.
export const registerPadelRoutes: ExtraRoutes = (_app, _pool, _auth) => {};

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
