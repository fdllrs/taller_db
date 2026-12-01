import {execFile} from 'node:child_process';
import {mkdir, mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, isAbsolute, join, posix, relative, resolve, sep} from 'node:path';
import {promisify} from 'node:util';
import type {ClientConfig} from 'pg';
import {
    applyMigrations,
    createPostgresScratch,
    generateCreate,
    projectSsotSchema,
    readCatalogState,
    readStoredCatalog,
    type ScratchHandle,
    type ScratchProvider,
    type SqlSsotInfo,
} from '@system-definition/postgres-migrations';
import type {DatabaseSettings} from '@system-definition/postgres-migrations/database';
import {loadSsot} from '@system-definition/postgres-migrations/ssot';
import type {Problem} from 'system-definition';

const execFileAsync = promisify(execFile);
const requireFromHere = createRequire(import.meta.url);

export const DEFAULT_RESTRICT_KEY = 'ssotmigrationverifyfixedkey';

export type CanonicalDiffResult = {
    readonly identical: boolean;
    readonly diff: string;
};

export type DiffLabels = {
    readonly expected?: string;
    readonly actual?: string;
};

export type CleanBaselineSource = 'ssot' | 'catalog-state' | 'migrations';

export type DumpDatabaseSchemaOptions = {
    readonly databaseSettings: DatabaseSettings;
    readonly databaseName: string;
    readonly schema: string;
    readonly outputFile: string;
    readonly restrictKey?: string;
    readonly pgDumpBin?: string;
};

export type VerifyMigrationsOptions = {
    readonly databaseSettings: DatabaseSettings;
    readonly migrationsDir: string;
    readonly targetSsot?: SqlSsotInfo;
    readonly ssotModule?: string;
    readonly fromRef?: string;
    readonly toRef?: string;
    readonly repoDir?: string;
    readonly fromMigrationsPath?: string;
    readonly toMigrationsPath?: string;
    readonly cleanSource?: CleanBaselineSource;
    readonly restrictKey?: string;
    readonly pgDumpBin?: string;
    readonly gitBin?: string;
    readonly tarBin?: string;
};

export type MigrationVerificationResult =
    | {
        readonly ok: true;
        readonly schema: string;
        readonly fromRef: string | null;
        readonly toRef: string | null;
        readonly cleanSource: CleanBaselineSource;
        readonly sourceMigrations: readonly string[];
        readonly upgradeMigrations: readonly string[];
        readonly cleanCanonical: string;
        readonly migratedCanonical: string;
        readonly diff: '';
        readonly scratchDatabases: readonly string[];
    }
    | {
        readonly ok: false;
        readonly kind: 'diff';
        readonly schema: string;
        readonly fromRef: string | null;
        readonly toRef: string | null;
        readonly cleanSource: CleanBaselineSource;
        readonly sourceMigrations: readonly string[];
        readonly upgradeMigrations: readonly string[];
        readonly cleanCanonical: string;
        readonly migratedCanonical: string;
        readonly diff: string;
        readonly message: string;
        readonly scratchDatabases: readonly string[];
    }
    | {
        readonly ok: false;
        readonly kind: 'config' | 'execution';
        readonly message: string;
        readonly details?: string;
        readonly scratchDatabases: readonly string[];
    };

type DiffOp = {
    readonly kind: 'equal' | 'remove' | 'add';
    readonly line: string;
    readonly expectedLine: number;
    readonly actualLine: number;
};

function normalizeLines(text: string): readonly string[] {
    const normalized = text.replace(/\r\n/g, '\n');
    if (normalized.length === 0) return [];
    const lines = normalized.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
}

function computeLineOps(expected: readonly string[], actual: readonly string[]): readonly DiffOp[] {
    const n = expected.length;
    const m = actual.length;
    const max = n + m;
    const offset = max;
    const v = new Int32Array(2 * max + 1);
    const trace: Int32Array[] = [];

    let foundD = 0;
    outer: for (let d = 0; d <= max; d++) {
        trace.push(v.slice());
        for (let k = -d; k <= d; k += 2) {
            const left = v[offset + k - 1] ?? 0;
            const up = v[offset + k + 1] ?? 0;
            let x: number;
            if (k === -d || (k !== d && left < up)) {
                x = up;
            } else {
                x = left + 1;
            }
            let y = x - k;
            while (x < n && y < m && expected[x] === actual[y]) {
                x++;
                y++;
            }
            v[offset + k] = x;
            if (x >= n && y >= m) {
                foundD = d;
                break outer;
            }
        }
    }

    const reversed: DiffOp[] = [];
    let x = n;
    let y = m;
    for (let d = foundD; d > 0; d--) {
        const prev = trace[d]!;
        const k = x - y;
        const left = prev[offset + k - 1] ?? 0;
        const up = prev[offset + k + 1] ?? 0;
        const prevK = k === -d || (k !== d && left < up) ? k + 1 : k - 1;
        const prevX = prev[offset + prevK] ?? 0;
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY) {
            x--;
            y--;
            reversed.push({kind: 'equal', line: expected[x]!, expectedLine: x + 1, actualLine: y + 1});
        }
        if (x === prevX) {
            y--;
            reversed.push({kind: 'add', line: actual[y]!, expectedLine: x + 1, actualLine: y + 1});
        } else {
            x--;
            reversed.push({kind: 'remove', line: expected[x]!, expectedLine: x + 1, actualLine: y + 1});
        }
    }
    while (x > 0 && y > 0) {
        x--;
        y--;
        reversed.push({kind: 'equal', line: expected[x]!, expectedLine: x + 1, actualLine: y + 1});
    }
    return reversed.reverse();
}

function formatUnifiedDiff(
    ops: readonly DiffOp[],
    expectedLabel: string,
    actualLabel: string,
    contextLines = 3,
): string {
    const changedIndices: number[] = [];
    for (let i = 0; i < ops.length; i++) {
        if (ops[i]!.kind !== 'equal') changedIndices.push(i);
    }
    if (changedIndices.length === 0) return '';

    const ranges: {start: number; end: number}[] = [];
    for (const index of changedIndices) {
        const start = Math.max(0, index - contextLines);
        const end = Math.min(ops.length - 1, index + contextLines);
        const last = ranges[ranges.length - 1];
        if (last && start <= last.end + 1) {
            last.end = Math.max(last.end, end);
        } else {
            ranges.push({start, end});
        }
    }

    const out: string[] = [`--- ${expectedLabel}`, `+++ ${actualLabel}`];
    for (const range of ranges) {
        const slice = ops.slice(range.start, range.end + 1);
        const first = slice[0]!;
        let expectedCount = 0;
        let actualCount = 0;
        for (const op of slice) {
            if (op.kind !== 'add') expectedCount++;
            if (op.kind !== 'remove') actualCount++;
        }
        const expectedStart = expectedCount === 0 ? Math.max(0, first.expectedLine - 1) : first.expectedLine;
        const actualStart = actualCount === 0 ? Math.max(0, first.actualLine - 1) : first.actualLine;
        out.push(`@@ -${expectedStart},${expectedCount} +${actualStart},${actualCount} @@`);
        for (const op of slice) {
            const prefix = op.kind === 'equal' ? ' ' : op.kind === 'remove' ? '-' : '+';
            out.push(`${prefix}${op.line}`);
        }
    }
    return `${out.join('\n')}\n`;
}

export function diffCanonicalSql(
    expected: string,
    actual: string,
    labels: DiffLabels = {},
): CanonicalDiffResult {
    const expectedLines = normalizeLines(expected);
    const actualLines = normalizeLines(actual);
    if (
        expectedLines.length === actualLines.length
        && expectedLines.every((line, index) => line === actualLines[index])
    ) {
        return {identical: true, diff: ''};
    }
    const ops = computeLineOps(expectedLines, actualLines);
    const diff = formatUnifiedDiff(
        ops,
        labels.expected ?? 'clean',
        labels.actual ?? 'migrated',
    );
    return {identical: diff.length === 0, diff};
}

function formatProblems(problems: readonly Problem[]): string {
    return problems
        .map(item => {
            const details = Object.entries(item.details ?? {})
                .map(([key, val]) => `${key}=${String(val)}`)
                .join(', ');
            return details.length > 0 ? `${item.messageKey} (${details})` : item.messageKey;
        })
        .join('; ');
}

function withDatabaseInConfig<T extends ClientConfig>(config: T, databaseName: string): T {
    if (config.connectionString === undefined) return config;
    const parsed = new URL(config.connectionString);
    parsed.pathname = `/${encodeURIComponent(databaseName)}`;
    return {...config, connectionString: parsed.toString()};
}

function settingsForScratchDatabase(settings: DatabaseSettings, databaseName: string): DatabaseSettings {
    return {
        database: withDatabaseInConfig({...settings.database, database: databaseName}, databaseName),
        initialUser: withDatabaseInConfig({...settings.initialUser}, databaseName),
        owner: withDatabaseInConfig({...settings.owner}, databaseName),
        appUser: withDatabaseInConfig({...settings.appUser}, databaseName),
    };
}

function extractPgDumpConnection(settings: DatabaseSettings): {
    readonly host: string | undefined;
    readonly port: string | undefined;
    readonly user: string | undefined;
    readonly password: string | undefined;
} {
    const rawConn = settings.initialUser.connectionString ?? settings.database.connectionString;
    const parsed = rawConn ? new URL(rawConn) : undefined;
    const host = settings.initialUser.host ?? settings.database.host ?? (parsed?.hostname || undefined);
    const rawPort = settings.initialUser.port ?? settings.database.port;
    const port = rawPort !== undefined ? String(rawPort) : (parsed?.port || undefined);
    const user = settings.initialUser.user || (parsed?.username ? decodeURIComponent(parsed.username) : undefined);
    const rawPassword = settings.initialUser.password ?? settings.database.password;
    const password = typeof rawPassword === 'string'
        ? rawPassword
        : (parsed?.password ? decodeURIComponent(parsed.password) : undefined);
    return {host, port, user, password};
}

function formatExecError(error: unknown, fallback: string): string {
    if (!(error instanceof Error)) return String(error);
    const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr.trim() : '';
    return stderr.length > 0 ? `${error.message}\n${stderr}` : (error.message || fallback);
}

export async function dumpDatabaseSchema(options: DumpDatabaseSchemaOptions): Promise<void> {
    const restrictKey = options.restrictKey ?? DEFAULT_RESTRICT_KEY;
    if (!/^[A-Za-z0-9]+$/.test(restrictKey)) {
        throw new Error(`Invalid pg_dump restrictKey "${restrictKey}": must be alphanumeric.`);
    }
    const conn = extractPgDumpConnection(options.databaseSettings);
    const args: string[] = [
        '-s',
        `--schema=${options.schema}`,
        `--restrict-key=${restrictKey}`,
        '--no-owner',
        '--no-privileges',
        '-d',
        options.databaseName,
        '-f',
        options.outputFile,
    ];
    if (conn.host !== undefined) args.push('-h', conn.host);
    if (conn.port !== undefined) args.push('-p', conn.port);
    if (conn.user !== undefined) args.push('-U', conn.user);

    const env: NodeJS.ProcessEnv = {...process.env};
    if (conn.password !== undefined) env['PGPASSWORD'] = conn.password;

    const bin = options.pgDumpBin ?? process.env['PG_DUMP_BIN'] ?? 'pg_dump';
    try {
        await execFileAsync(bin, args, {env, maxBuffer: 16 * 1024 * 1024});
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            throw new Error(`pg_dump binary "${bin}" was not found in PATH. Install PostgreSQL 18.6 client tools or set PG_DUMP_BIN.`);
        }
        throw new Error(`pg_dump failed for database "${options.databaseName}": ${formatExecError(error, 'unknown error')}`);
    }
}

export async function canonicalizeSqlDump(inputFile: string, outputFile: string): Promise<string> {
    const cliPath = requireFromHere.resolve('pg-dump-compare/dist/cli.js');
    try {
        await execFileAsync(
            process.execPath,
            [cliPath, '--canonical', inputFile, '-o', outputFile, '-oti'],
            {maxBuffer: 16 * 1024 * 1024},
        );
    } catch (error) {
        throw new Error(`pg-dump-compare failed for "${inputFile}": ${formatExecError(error, 'unknown error')}`);
    }
    return readFile(outputFile, 'utf8');
}

async function resolveExistingPath(targetPath: string): Promise<string> {
    let current = resolve(targetPath);
    while (true) {
        try {
            return await realpath(current);
        } catch {
            const parent = dirname(current);
            if (parent === current) return current;
            current = parent;
        }
    }
}

function normalizeGitSubpath(subpath: string): string {
    const slashNormalized = subpath.split(sep).join('/');
    const cleaned = posix.normalize(slashNormalized).replace(/^\/+/, '').replace(/\/+$/, '');
    return cleaned === '.' ? '' : cleaned;
}

async function resolveGitRoot(
    options: Pick<VerifyMigrationsOptions, 'repoDir' | 'migrationsDir' | 'gitBin'>,
): Promise<{readonly ok: true; readonly repoRoot: string} | {readonly ok: false; readonly message: string; readonly details?: string}> {
    const gitBin = options.gitBin ?? 'git';
    const searchDir = options.repoDir !== undefined
        ? resolve(options.repoDir)
        : await resolveExistingPath(options.migrationsDir);
    try {
        const {stdout} = await execFileAsync(gitBin, ['-C', searchDir, 'rev-parse', '--show-toplevel']);
        const rawRoot = stdout.trim();
        if (rawRoot.length === 0) {
            return {ok: false, message: `Could not locate a git repository starting from "${searchDir}".`};
        }
        return {ok: true, repoRoot: await realpath(rawRoot)};
    } catch (error) {
        return {
            ok: false,
            message: `Could not locate a git repository starting from "${searchDir}".`,
            details: formatExecError(error, 'git rev-parse failed'),
        };
    }
}

async function resolveArchiveSubpath(
    repoRoot: string,
    migrationsDir: string,
    explicitPath: string | undefined,
): Promise<{readonly ok: true; readonly subpath: string} | {readonly ok: false; readonly message: string}> {
    if (explicitPath !== undefined) {
        const normalized = normalizeGitSubpath(explicitPath);
        if (normalized.startsWith('..') || isAbsolute(explicitPath)) {
            return {ok: false, message: `Git migrations path "${explicitPath}" must be relative to repository root.`};
        }
        return {ok: true, subpath: normalized};
    }
    let resolvedMigrations: string;
    try {
        resolvedMigrations = await realpath(resolve(migrationsDir));
    } catch {
        resolvedMigrations = resolve(migrationsDir);
    }
    const rel = relative(repoRoot, resolvedMigrations);
    const normalized = normalizeGitSubpath(rel);
    if (normalized === '..' || normalized.startsWith('../') || isAbsolute(rel)) {
        return {
            ok: false,
            message: `Migrations directory "${migrationsDir}" is outside git repository "${repoRoot}".`,
        };
    }
    return {ok: true, subpath: normalized};
}

async function extractGitRefDirectory(options: {
    readonly repoRoot: string;
    readonly ref: string;
    readonly subpath: string;
    readonly tempDir: string;
    readonly slotName: string;
    readonly gitBin: string;
    readonly tarBin: string;
}): Promise<
    | {readonly ok: true; readonly directory: string}
    | {readonly ok: false; readonly kind: 'config' | 'execution'; readonly message: string; readonly details?: string}
> {
    if (options.ref.trim().length === 0 || options.ref.startsWith('-')) {
        return {ok: false, kind: 'config', message: `Invalid git ref "${options.ref}".`};
    }
    try {
        await execFileAsync(options.gitBin, ['-C', options.repoRoot, 'rev-parse', '--verify', '--quiet', `${options.ref}^{tree}`]);
    } catch (error) {
        return {
            ok: false,
            kind: 'config',
            message: `Git ref "${options.ref}" was not found in repository "${options.repoRoot}".`,
            details: formatExecError(error, 'git rev-parse failed'),
        };
    }

    const tarFile = join(options.tempDir, `${options.slotName}.tar`);
    const destDir = join(options.tempDir, options.slotName);
    await mkdir(destDir, {recursive: true});

    const archiveArgs = ['-C', options.repoRoot, 'archive', '--format=tar', `--output=${tarFile}`, options.ref];
    if (options.subpath.length > 0) {
        archiveArgs.push('--', options.subpath);
    }
    try {
        await execFileAsync(options.gitBin, archiveArgs);
    } catch (error) {
        return {
            ok: false,
            kind: 'config',
            message: `Failed to export "${options.subpath || '.'}" from git ref "${options.ref}".`,
            details: formatExecError(error, 'git archive failed'),
        };
    }

    try {
        await execFileAsync(options.tarBin, ['-xf', tarFile, '-C', destDir]);
    } catch (error) {
        return {
            ok: false,
            kind: 'execution',
            message: `Failed to extract archive for git ref "${options.ref}".`,
            details: formatExecError(error, 'tar extraction failed'),
        };
    }

    const directory = options.subpath.length > 0 ? join(destDir, options.subpath) : destDir;
    return {ok: true, directory};
}

async function applyCatalogDirectory(
    directory: string,
    settings: DatabaseSettings,
    label: string,
): Promise<
    | {readonly ok: true; readonly appliedIds: readonly string[]}
    | {readonly ok: false; readonly message: string; readonly details: string}
> {
    const catalogResult = await readStoredCatalog(directory);
    if (!catalogResult.ok) {
        return {
            ok: false,
            message: `Failed to read migration catalog for ${label} at "${directory}".`,
            details: formatProblems(catalogResult.problems),
        };
    }
    const applied = await applyMigrations(directory, catalogResult.value, settings);
    if (!applied.ok) {
        return {
            ok: false,
            message: `Failed to apply migrations for ${label} from "${directory}".`,
            details: formatProblems(applied.problems),
        };
    }
    const appliedIds = applied.value.migrations
        .filter(entry => entry.applied)
        .map(entry => entry.migration.id);
    return {ok: true, appliedIds};
}

async function createCleanFromSsot(
    handle: ScratchHandle,
    targetSsot: SqlSsotInfo,
    schema: string,
): Promise<{readonly ok: true} | {readonly ok: false; readonly message: string; readonly details: string}> {
    const projected = projectSsotSchema(targetSsot, schema);
    if (!projected.ok) {
        return {
            ok: false,
            message: 'Failed to project clean N+1 SSOT schema.',
            details: formatProblems(projected.problems),
        };
    }
    const plan = generateCreate(projected.value);
    if (!plan.ok) {
        return {
            ok: false,
            message: 'Failed to generate clean N+1 CREATE statements.',
            details: formatProblems(plan.problems),
        };
    }
    for (const statement of plan.value.statements) {
        await handle.session.query(statement.text, statement.values);
    }
    return {ok: true};
}

async function destroyScratch(
    provider: ScratchProvider | undefined,
    handle: ScratchHandle | undefined,
    errors: string[],
): Promise<void> {
    if (provider === undefined || handle === undefined) return;
    try {
        const destroyed = await provider.destroy(handle);
        if (!destroyed.ok) {
            errors.push(`Failed to destroy scratch database "${handle.id}": ${formatProblems(destroyed.problems)}`);
        }
    } catch (error) {
        errors.push(`Failed to destroy scratch database "${handle.id}": ${error instanceof Error ? error.message : String(error)}`);
    }
}

export async function verifyMigrations(options: VerifyMigrationsOptions): Promise<MigrationVerificationResult> {
    const {schema} = options.databaseSettings.database;
    const cleanSource: CleanBaselineSource = options.cleanSource
        ?? (options.targetSsot !== undefined || options.ssotModule !== undefined ? 'ssot' : 'catalog-state');
    const scratchDatabases: string[] = [];

    if (cleanSource === 'ssot' && options.targetSsot === undefined && options.ssotModule === undefined) {
        return {
            ok: false,
            kind: 'config',
            message: 'cleanSource="ssot" requires either targetSsot or ssotModule.',
            scratchDatabases,
        };
    }

    let resolvedTargetSsot: SqlSsotInfo | undefined = options.targetSsot;
    if (cleanSource === 'ssot' && resolvedTargetSsot === undefined && options.ssotModule !== undefined) {
        const loaded = await loadSsot(options.ssotModule, schema);
        if (!loaded.ok) {
            return {
                ok: false,
                kind: 'config',
                message: `Failed to load SSOT module "${options.ssotModule}".`,
                details: formatProblems(loaded.problems),
                scratchDatabases,
            };
        }
        resolvedTargetSsot = loaded.value;
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'ssot-migration-verify-'));
    const scratchConfig: ClientConfig = {
        ...options.databaseSettings.database,
        ...options.databaseSettings.initialUser,
    };
    const migratedScratch = createPostgresScratch(scratchConfig, []);
    const cleanScratch = createPostgresScratch(scratchConfig, cleanSource === 'migrations' ? [] : [schema]);
    let migratedHandle: ScratchHandle | undefined;
    let cleanHandle: ScratchHandle | undefined;
    const cleanupErrors: string[] = [];

    try {
        const gitBin = options.gitBin ?? 'git';
        const tarBin = options.tarBin ?? 'tar';
        let fromMigrationsDir: string | undefined;
        let toMigrationsDir = resolve(options.migrationsDir);

        if (options.fromRef !== undefined || options.toRef !== undefined) {
            const gitRootResult = await resolveGitRoot(options);
            if (!gitRootResult.ok) {
                return {
                    ok: false,
                    kind: 'config',
                    message: gitRootResult.message,
                    ...(gitRootResult.details !== undefined ? {details: gitRootResult.details} : {}),
                    scratchDatabases,
                };
            }

            if (options.fromRef !== undefined) {
                const subpathResult = await resolveArchiveSubpath(
                    gitRootResult.repoRoot,
                    options.migrationsDir,
                    options.fromMigrationsPath,
                );
                if (!subpathResult.ok) {
                    return {ok: false, kind: 'config', message: subpathResult.message, scratchDatabases};
                }
                const extracted = await extractGitRefDirectory({
                    repoRoot: gitRootResult.repoRoot,
                    ref: options.fromRef,
                    subpath: subpathResult.subpath,
                    tempDir,
                    slotName: 'git-from',
                    gitBin,
                    tarBin,
                });
                if (!extracted.ok) return {...extracted, scratchDatabases};
                fromMigrationsDir = extracted.directory;
            }

            if (options.toRef !== undefined) {
                const subpathResult = await resolveArchiveSubpath(
                    gitRootResult.repoRoot,
                    options.migrationsDir,
                    options.toMigrationsPath,
                );
                if (!subpathResult.ok) {
                    return {ok: false, kind: 'config', message: subpathResult.message, scratchDatabases};
                }
                const extracted = await extractGitRefDirectory({
                    repoRoot: gitRootResult.repoRoot,
                    ref: options.toRef,
                    subpath: subpathResult.subpath,
                    tempDir,
                    slotName: 'git-to',
                    gitBin,
                    tarBin,
                });
                if (!extracted.ok) return {...extracted, scratchDatabases};
                toMigrationsDir = extracted.directory;
            }
        }

        const createdMigrated = await migratedScratch.create('upgrade-source');
        if (!createdMigrated.ok) {
            return {
                ok: false,
                kind: 'execution',
                message: 'Failed to create scratch database for migrated schema.',
                details: formatProblems(createdMigrated.problems),
                scratchDatabases,
            };
        }
        migratedHandle = createdMigrated.value;
        scratchDatabases.push(migratedHandle.id);

        const migratedSettings = settingsForScratchDatabase(options.databaseSettings, migratedHandle.id);
        let sourceMigrations: readonly string[] = [];

        if (fromMigrationsDir !== undefined) {
            const appliedSource = await applyCatalogDirectory(
                fromMigrationsDir,
                migratedSettings,
                `source (${options.fromRef ?? 'from'})`,
            );
            if (!appliedSource.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: appliedSource.message,
                    details: appliedSource.details,
                    scratchDatabases,
                };
            }
            sourceMigrations = appliedSource.appliedIds;
        }

        const appliedTarget = await applyCatalogDirectory(
            toMigrationsDir,
            migratedSettings,
            `target (${options.toRef ?? 'working-tree'})`,
        );
        if (!appliedTarget.ok) {
            return {
                ok: false,
                kind: 'execution',
                message: appliedTarget.message,
                details: appliedTarget.details,
                scratchDatabases,
            };
        }
        const sourceSet = new Set(sourceMigrations);
        const upgradeMigrations = appliedTarget.appliedIds.filter(id => !sourceSet.has(id));

        const createdClean = await cleanScratch.create('clean-target');
        if (!createdClean.ok) {
            return {
                ok: false,
                kind: 'execution',
                message: 'Failed to create scratch database for clean N+1 schema.',
                details: formatProblems(createdClean.problems),
                scratchDatabases,
            };
        }
        cleanHandle = createdClean.value;
        scratchDatabases.push(cleanHandle.id);

        if (cleanSource === 'ssot') {
            const provisioned = await createCleanFromSsot(cleanHandle, resolvedTargetSsot!, schema);
            if (!provisioned.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: provisioned.message,
                    details: provisioned.details,
                    scratchDatabases,
                };
            }
        } else if (cleanSource === 'catalog-state') {
            const catalogResult = await readStoredCatalog(toMigrationsDir);
            if (!catalogResult.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: `Failed to read target migration catalog at "${toMigrationsDir}".`,
                    details: formatProblems(catalogResult.problems),
                    scratchDatabases,
                };
            }
            const targetState = await readCatalogState(
                toMigrationsDir,
                catalogResult.value,
                catalogResult.value.releases.length - 1,
            );
            if (!targetState.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: 'Failed to read target release state from migration catalog.',
                    details: formatProblems(targetState.problems),
                    scratchDatabases,
                };
            }
            const provisioned = await createCleanFromSsot(cleanHandle, targetState.value, schema);
            if (!provisioned.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: provisioned.message,
                    details: provisioned.details,
                    scratchDatabases,
                };
            }
        } else {
            const cleanSettings = settingsForScratchDatabase(options.databaseSettings, cleanHandle.id);
            const appliedClean = await applyCatalogDirectory(toMigrationsDir, cleanSettings, 'clean N+1');
            if (!appliedClean.ok) {
                return {
                    ok: false,
                    kind: 'execution',
                    message: appliedClean.message,
                    details: appliedClean.details,
                    scratchDatabases,
                };
            }
        }

        const migratedDumpFile = join(tempDir, 'migrated.sql');
        const cleanDumpFile = join(tempDir, 'clean.sql');
        const migratedCanFile = join(tempDir, 'migrated.can.sql');
        const cleanCanFile = join(tempDir, 'clean.can.sql');

        await dumpDatabaseSchema({
            databaseSettings: options.databaseSettings,
            databaseName: migratedHandle.id,
            schema,
            outputFile: migratedDumpFile,
            ...(options.restrictKey !== undefined ? {restrictKey: options.restrictKey} : {}),
            ...(options.pgDumpBin !== undefined ? {pgDumpBin: options.pgDumpBin} : {}),
        });
        await dumpDatabaseSchema({
            databaseSettings: options.databaseSettings,
            databaseName: cleanHandle.id,
            schema,
            outputFile: cleanDumpFile,
            ...(options.restrictKey !== undefined ? {restrictKey: options.restrictKey} : {}),
            ...(options.pgDumpBin !== undefined ? {pgDumpBin: options.pgDumpBin} : {}),
        });

        const [cleanCanonical, migratedCanonical] = await Promise.all([
            canonicalizeSqlDump(cleanDumpFile, cleanCanFile),
            canonicalizeSqlDump(migratedDumpFile, migratedCanFile),
        ]);

        const expectedLabel = `clean N+1 (${cleanSource}${options.toRef ? ` @ ${options.toRef}` : ''})`;
        const actualLabel = options.fromRef
            ? `migrated (${options.fromRef} -> ${options.toRef ?? 'working-tree'})`
            : `migrated (${options.toRef ?? 'working-tree'})`;
        const compared = diffCanonicalSql(cleanCanonical, migratedCanonical, {
            expected: expectedLabel,
            actual: actualLabel,
        });

        if (!compared.identical) {
            return {
                ok: false,
                kind: 'diff',
                schema,
                fromRef: options.fromRef ?? null,
                toRef: options.toRef ?? null,
                cleanSource,
                sourceMigrations,
                upgradeMigrations,
                cleanCanonical,
                migratedCanonical,
                diff: compared.diff,
                message: `Schema mismatch detected between ${expectedLabel} and ${actualLabel}.`,
                scratchDatabases,
            };
        }

        return {
            ok: true,
            schema,
            fromRef: options.fromRef ?? null,
            toRef: options.toRef ?? null,
            cleanSource,
            sourceMigrations,
            upgradeMigrations,
            cleanCanonical,
            migratedCanonical,
            diff: '',
            scratchDatabases,
        };
    } catch (error) {
        return {
            ok: false,
            kind: 'execution',
            message: error instanceof Error ? error.message : String(error),
            scratchDatabases,
        };
    } finally {
        await destroyScratch(migratedScratch, migratedHandle, cleanupErrors);
        await destroyScratch(cleanScratch, cleanHandle, cleanupErrors);
        try {
            await rm(tempDir, {recursive: true, force: true});
        } catch (error) {
            cleanupErrors.push(`Failed to remove temp directory "${tempDir}": ${error instanceof Error ? error.message : String(error)}`);
        }
        if (cleanupErrors.length > 0) {
            throw new Error(cleanupErrors.join('\n'));
        }
    }
}
