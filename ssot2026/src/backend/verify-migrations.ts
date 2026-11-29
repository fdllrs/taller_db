import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadDatabaseSettings} from '@system-definition/postgres-migrations/database';
import {
    verifyMigrations,
    type CleanBaselineSource,
    type VerifyMigrationsOptions,
} from './migration-verify.js';

export type VerifyMigrationsCliDefaults = {
    readonly databaseModule?: string;
    readonly ssotModule?: string;
    readonly migrationsDir?: string;
    readonly repoDir?: string;
    readonly cleanSource?: CleanBaselineSource;
};

export type VerifyMigrationsCliIo = {
    readonly stdout?: (text: string) => void;
    readonly stderr?: (text: string) => void;
};

type ParsedCliArgs =
    | {readonly kind: 'help'}
    | {readonly kind: 'error'; readonly message: string}
    | {
        readonly kind: 'run';
        readonly databaseModule: string | undefined;
        readonly ssotModule: string | undefined;
        readonly ssotExplicit: boolean;
        readonly noSsot: boolean;
        readonly migrationsDir: string | undefined;
        readonly fromRef: string | undefined;
        readonly toRef: string | undefined;
        readonly repoDir: string | undefined;
        readonly fromMigrationsPath: string | undefined;
        readonly toMigrationsPath: string | undefined;
        readonly cleanSource: CleanBaselineSource | undefined;
        readonly restrictKey: string | undefined;
        readonly pgDumpBin: string | undefined;
    };

const VALID_CLEAN_SOURCES = new Set<string>(['ssot', 'catalog-state', 'migrations']);

const USAGE = [
    'Usage: verify-migrations [options]',
    '',
    'Options:',
    '  --database <module.js>      Module exporting databaseSettings',
    '  --ssot <module.js>          Module exporting ssot, sqlMapping[, postgresStorage]',
    '  --no-ssot                   Do not use default SSOT module for clean baseline',
    '  --directory <dir>           Migrations directory (default: migrations)',
    '  --from <git-ref>            Git tag/ref for version N (extracted via git archive)',
    '  --to <git-ref>              Git tag/ref for version N+1 (default: working tree)',
    '  --repo <dir>                Git repository directory (default: auto-detected)',
    '  --from-path <rel-path>      Migrations subpath inside --from ref',
    '  --to-path <rel-path>        Migrations subpath inside --to ref',
    '  --clean-source <source>     Clean baseline source: ssot | catalog-state | migrations',
    '  --restrict-key <key>        Alphanumeric key for pg_dump --restrict-key',
    '  --pg-dump <bin>             Path to pg_dump binary (default: PG_DUMP_BIN or pg_dump)',
    '  -h, --help                  Show this help message',
].join('\n');

export function parseVerifyMigrationsArgs(argv: readonly string[]): ParsedCliArgs {
    let databaseModule: string | undefined;
    let ssotModule: string | undefined;
    let ssotExplicit = false;
    let noSsot = false;
    let migrationsDir: string | undefined;
    let fromRef: string | undefined;
    let toRef: string | undefined;
    let repoDir: string | undefined;
    let fromMigrationsPath: string | undefined;
    let toMigrationsPath: string | undefined;
    let cleanSource: CleanBaselineSource | undefined;
    let restrictKey: string | undefined;
    let pgDumpBin: string | undefined;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;
        if (arg === '--help' || arg === '-h') return {kind: 'help'};
        if (arg === '--no-ssot') {
            noSsot = true;
            continue;
        }
        const readValue = (): string | null => {
            const next = argv[i + 1];
            if (next === undefined || next.startsWith('-')) return null;
            i++;
            return next;
        };
        if (arg === '--database') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --database.'};
            databaseModule = val;
        } else if (arg === '--ssot') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --ssot.'};
            ssotModule = val;
            ssotExplicit = true;
        } else if (arg === '--directory') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --directory.'};
            migrationsDir = val;
        } else if (arg === '--from') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --from.'};
            fromRef = val;
        } else if (arg === '--to') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --to.'};
            toRef = val;
        } else if (arg === '--repo') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --repo.'};
            repoDir = val;
        } else if (arg === '--from-path') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --from-path.'};
            fromMigrationsPath = val;
        } else if (arg === '--to-path') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --to-path.'};
            toMigrationsPath = val;
        } else if (arg === '--clean-source') {
            const val = readValue();
            if (val === null || !VALID_CLEAN_SOURCES.has(val)) {
                return {kind: 'error', message: `Invalid --clean-source "${val ?? ''}". Expected ssot, catalog-state, or migrations.`};
            }
            cleanSource = val as CleanBaselineSource;
        } else if (arg === '--restrict-key') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --restrict-key.'};
            restrictKey = val;
        } else if (arg === '--pg-dump') {
            const val = readValue();
            if (val === null) return {kind: 'error', message: 'Missing value for --pg-dump.'};
            pgDumpBin = val;
        } else {
            return {kind: 'error', message: `Unknown argument "${arg}".\n\n${USAGE}`};
        }
    }

    return {
        kind: 'run',
        databaseModule,
        ssotModule,
        ssotExplicit,
        noSsot,
        migrationsDir,
        fromRef,
        toRef,
        repoDir,
        fromMigrationsPath,
        toMigrationsPath,
        cleanSource,
        restrictKey,
        pgDumpBin,
    };
}

export async function runVerifyMigrationsCli(
    argv: readonly string[],
    defaults: VerifyMigrationsCliDefaults = {},
    io: VerifyMigrationsCliIo = {},
): Promise<number> {
    const out = io.stdout ?? (text => { process.stdout.write(`${text}\n`); });
    const err = io.stderr ?? (text => { process.stderr.write(`${text}\n`); });

    const parsed = parseVerifyMigrationsArgs(argv);
    if (parsed.kind === 'help') {
        out(USAGE);
        return 0;
    }
    if (parsed.kind === 'error') {
        err(parsed.message);
        return 2;
    }

    const databaseModule = parsed.databaseModule ?? defaults.databaseModule;
    if (databaseModule === undefined) {
        err(`Missing required option --database.\n\n${USAGE}`);
        return 2;
    }

    const loadedSettings = await loadDatabaseSettings(databaseModule);
    if (!loadedSettings.ok) {
        err(`Failed to load database settings from "${databaseModule}": ${JSON.stringify(loadedSettings.problems)}`);
        return 2;
    }

    const useDefaultSsot = !parsed.noSsot && parsed.toRef === undefined && parsed.cleanSource === undefined;
    const effectiveSsotModule = parsed.ssotExplicit
        ? parsed.ssotModule
        : (useDefaultSsot ? defaults.ssotModule : undefined);
    const effectiveCleanSource = parsed.cleanSource
        ?? (parsed.toRef !== undefined && !parsed.ssotExplicit ? 'catalog-state' : defaults.cleanSource);

    const options: VerifyMigrationsOptions = {
        databaseSettings: loadedSettings.value,
        migrationsDir: parsed.migrationsDir ?? defaults.migrationsDir ?? 'migrations',
        ...(effectiveSsotModule !== undefined ? {ssotModule: effectiveSsotModule} : {}),
        ...(parsed.fromRef !== undefined ? {fromRef: parsed.fromRef} : {}),
        ...(parsed.toRef !== undefined ? {toRef: parsed.toRef} : {}),
        ...((parsed.repoDir ?? defaults.repoDir) !== undefined ? {repoDir: (parsed.repoDir ?? defaults.repoDir)!} : {}),
        ...(parsed.fromMigrationsPath !== undefined ? {fromMigrationsPath: parsed.fromMigrationsPath} : {}),
        ...(parsed.toMigrationsPath !== undefined ? {toMigrationsPath: parsed.toMigrationsPath} : {}),
        ...(effectiveCleanSource !== undefined ? {cleanSource: effectiveCleanSource} : {}),
        ...(parsed.restrictKey !== undefined ? {restrictKey: parsed.restrictKey} : {}),
        ...(parsed.pgDumpBin !== undefined ? {pgDumpBin: parsed.pgDumpBin} : {}),
    };

    const result = await verifyMigrations(options);
    if (result.ok) {
        const range = result.fromRef
            ? `${result.fromRef} (${result.sourceMigrations.length} base) -> ${result.toRef ?? 'working-tree'} (+${result.upgradeMigrations.length} upgraded)`
            : `${result.toRef ?? 'working-tree'} (${result.upgradeMigrations.length} migrations)`;
        out(`Migration verification passed for schema "${result.schema}" (${range} vs clean ${result.cleanSource}).`);
        return 0;
    }

    if (result.kind === 'diff') {
        err(`Migration verification FAILED: ${result.message}`);
        err(result.diff.trimEnd());
        return 1;
    }

    err(`Migration verification error (${result.kind}): ${result.message}`);
    if (result.details) err(result.details);
    return result.kind === 'config' ? 2 : 3;
}

function isMain(moduleUrl: string): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    const resolved = resolve(entry);
    const file = fileURLToPath(moduleUrl);
    return resolved === file || `${resolved}.js` === file;
}

if (isMain(import.meta.url)) {
    void runVerifyMigrationsCli(process.argv.slice(2))
        .then(code => {
            process.exitCode = code;
        })
        .catch(error => {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 3;
        });
}
