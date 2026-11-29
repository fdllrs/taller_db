import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadExamples, type LoadExamplesOptions} from 'ssot2026';
import {databaseConfig} from './database.js';
import {padelSystem} from './system.js';

export const defaultDataDirectory = fileURLToPath(new URL('../data', import.meta.url));
export type LoadPadelDataOptions = LoadExamplesOptions;

export async function loadPadelData(
    directory: string = defaultDataDirectory,
    options: LoadPadelDataOptions = {},
): Promise<number> {
    return loadExamples(padelSystem, directory, {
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
    void loadPadelData(process.argv[2] ?? defaultDataDirectory)
        .then(count => {
            console.log(`Se cargaron ${count} filas de prueba de pádel.`);
        })
        .catch(error => {
            console.error(error instanceof Error ? error.message : 'No se pudieron cargar los datos de prueba.');
            process.exitCode = 1;
        });
}
