import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Pool, type ClientConfig} from 'pg';
import type {AppSystem} from './app-system.js';
import {databaseConfig as defaultDatabaseConfig} from './database.js';
import {loadTabData} from './tab-data.js';

export type LoadExamplesOptions = {
    pool?: Pool;
    databaseConfig?: ClientConfig;
};

export async function loadExamples<S extends AppSystem>(
    system: S,
    directory: string,
    options: LoadExamplesOptions = {},
): Promise<number> {
    const ownsPool = !options.pool;
    const pool = options.pool ?? new Pool(options.databaseConfig ?? defaultDatabaseConfig);
    try {
        return await loadTabData(system, pool, directory);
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
    const directory = process.argv[2] ?? fileURLToPath(new URL('../../examples/data/', import.meta.url));
    void import('./system.js')
        .then(({exampleSystem}) => loadExamples(exampleSystem, directory))
        .then(count => {
            console.log(`Se cargaron ${count} filas.`);
        })
        .catch((error: unknown) => {
            console.error('No se cargaron los datos:', error instanceof Error ? error.message : 'Error desconocido.');
            process.exitCode = 1;
        });
}
