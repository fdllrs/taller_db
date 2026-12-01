import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createValidatedPool, loadExamples, type LoadExamplesOptions} from 'ssot2026';
import {createPadelPool, databaseConfig} from './database.js';
import {padelSystem} from './system.js';

export const defaultDataDirectory = fileURLToPath(new URL('../data', import.meta.url));
export type LoadPadelDataOptions = LoadExamplesOptions & {
    readonly ifEmpty?: boolean;
};

async function isDatabaseSeeded(rawPool: NonNullable<LoadExamplesOptions['pool']>): Promise<boolean> {
    const pool = createValidatedPool(padelSystem, rawPool);
    const [provincias, usuarios] = await Promise.all([
        pool.query('SELECT 1 FROM ssot.provincias LIMIT 1'),
        pool.query('SELECT 1 FROM ssot.usuarios LIMIT 1'),
    ]);
    return provincias.rows.length > 0 || usuarios.rows.length > 0;
}

export async function loadPadelData(
    directory: string = defaultDataDirectory,
    options: LoadPadelDataOptions = {},
): Promise<number> {
    const {ifEmpty = false, ...exampleOptions} = options;
    if (!ifEmpty) {
        return loadExamples(padelSystem, directory, {
            databaseConfig,
            ...exampleOptions,
        });
    }

    const ownsPool = !exampleOptions.pool;
    const pool = exampleOptions.pool ?? createPadelPool(
        exampleOptions.databaseConfig ?? databaseConfig,
        exampleOptions.timezone,
    );
    try {
        if (await isDatabaseSeeded(pool)) {
            return 0;
        }
        return await loadExamples(padelSystem, directory, {
            ...exampleOptions,
            pool,
        });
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
    const args = process.argv.slice(2);
    const ifEmpty = args.includes('--if-empty');
    const directory = args.find(arg => !arg.startsWith('-')) ?? defaultDataDirectory;
    void loadPadelData(directory, {ifEmpty})
        .then(count => {
            if (ifEmpty && count === 0) {
                console.log('Los datos de prueba de pádel ya estaban cargados; se omite la carga.');
                return;
            }
            console.log(`Se cargaron ${count} filas de prueba de pádel.`);
        })
        .catch(error => {
            console.error(error instanceof Error ? error.message : 'No se pudieron cargar los datos de prueba.');
            process.exitCode = 1;
        });
}
