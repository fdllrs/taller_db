import {createAdmin, type CreateAdminOptions} from 'ssot2026';
import {databaseConfig} from './database.js';
import {isMain} from './is-main.js';
import {padelSystem} from './system.js';

export type CreatePadelAdminOptions = CreateAdminOptions;

export async function createPadelAdmin(options: CreatePadelAdminOptions = {}) {
    return createAdmin(padelSystem, {
        databaseConfig,
        ...options,
    });
}

if (isMain(import.meta.url)) {
    void createPadelAdmin().catch(error => {
        console.error(error instanceof Error ? error.message : 'No se pudo inicializar el usuario administrador.');
        process.exitCode = 1;
    });
}
