import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
    runVerifyMigrationsCli,
    verifyMigrations,
    type MigrationVerificationResult,
    type VerifyMigrationsCliDefaults,
    type VerifyMigrationsCliIo,
    type VerifyMigrationsOptions,
} from 'ssot2026';
import {databaseSettings} from './database.js';

export const defaultMigrationsDirectory = fileURLToPath(new URL('../migrations', import.meta.url));
export const defaultSsotModule = fileURLToPath(new URL('./system.js', import.meta.url));
export const defaultDatabaseModule = fileURLToPath(new URL('./database.js', import.meta.url));

export type VerifyPadelMigrationsOptions = Omit<
    VerifyMigrationsOptions,
    'databaseSettings' | 'migrationsDir' | 'ssotModule'
> & {
    readonly databaseSettings?: VerifyMigrationsOptions['databaseSettings'];
    readonly migrationsDir?: string;
    readonly ssotModule?: string;
};

export async function verifyPadelMigrations(
    options: VerifyPadelMigrationsOptions = {},
): Promise<MigrationVerificationResult> {
    const cleanSource = options.cleanSource;
    const useDefaultSsot = options.targetSsot === undefined
        && options.ssotModule === undefined
        && options.toRef === undefined
        && (cleanSource === undefined || cleanSource === 'ssot');

    return verifyMigrations({
        ...options,
        databaseSettings: options.databaseSettings ?? databaseSettings,
        migrationsDir: options.migrationsDir ?? defaultMigrationsDirectory,
        ...(options.ssotModule !== undefined
            ? {ssotModule: options.ssotModule}
            : useDefaultSsot
                ? {ssotModule: defaultSsotModule}
                : {}),
    });
}

export const padelVerifyCliDefaults: VerifyMigrationsCliDefaults = {
    databaseModule: defaultDatabaseModule,
    ssotModule: defaultSsotModule,
    migrationsDir: defaultMigrationsDirectory,
};

export async function runPadelVerifyMigrationsCli(
    argv: readonly string[],
    io?: VerifyMigrationsCliIo,
): Promise<number> {
    return runVerifyMigrationsCli(argv, padelVerifyCliDefaults, io);
}

function isMain(moduleUrl: string): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    const resolved = resolve(entry);
    const file = fileURLToPath(moduleUrl);
    return resolved === file || `${resolved}.js` === file;
}

if (isMain(import.meta.url)) {
    void runPadelVerifyMigrationsCli(process.argv.slice(2))
        .then(code => {
            process.exitCode = code;
        })
        .catch(error => {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 3;
        });
}
