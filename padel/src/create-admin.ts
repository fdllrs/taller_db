import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createAdmin, type CreateAdminOptions} from 'ssot2026';
import {databaseConfig} from './database.js';
import {padelSystem} from './system.js';

export type CreatePadelAdminOptions = CreateAdminOptions;

export async function createPadelAdmin(options: CreatePadelAdminOptions = {}) {
    return createAdmin(padelSystem, {
        databaseConfig,
        ...options,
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
    void createPadelAdmin().catch(error => {
        console.error(error instanceof Error ? error.message : 'No se pudo inicializar el usuario administrador.');
        process.exitCode = 1;
    });
}
