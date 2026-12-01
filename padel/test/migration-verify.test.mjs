import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';
import {
    applyMigrations,
    connectPostgres,
    createPostgresScratch,
    decodeSqlSsot,
    generateSsotMigration,
    inferSsotMigration,
    readStoredCatalog,
} from '@system-definition/postgres-migrations';
import {databaseSettings} from '../dist/database.js';
import {sqlMapping, ssot} from '../dist/system.js';
import {verifyPadelMigrations} from '../dist/verify-migrations.js';

const execFileAsync = promisify(execFile);

const unwrap = result => {
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    return result.value;
};

async function git(cwd, ...args) {
    return execFileAsync('git', args, {
        cwd,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Padel Test',
            GIT_AUTHOR_EMAIL: 'padel-test@example.com',
            GIT_COMMITTER_NAME: 'Padel Test',
            GIT_COMMITTER_EMAIL: 'padel-test@example.com',
        },
    });
}

function buildV2Snapshot({includeFk, includeUnique}) {
    const cloned = structuredClone(ssot);
    cloned.records.zona = {
        provincia: {
            ...cloned.records.localidad.provincia,
        },
        zona: {
            ...cloned.records.provincia.provincia,
            name: 'zona',
            inputName: 'zona',
            label: 'Zona',
        },
        nombre: {
            ...cloned.records.provincia.nombre,
            name: 'nombre',
            inputName: 'nombre',
            label: 'Nombre',
        },
        prioridad: {
            ...cloned.records.cancha.cancha,
            name: 'prioridad',
            inputName: 'prioridad',
            label: 'Prioridad',
        },
    };
    cloned.entities.zonas = {
        name: 'zonas',
        record: 'zona',
        fields: cloned.records.zona,
        pk: ['provincia', 'zona'],
        fks: includeFk
            ? {
                provincia: {
                    entity: 'provincias',
                    fields: {provincia: 'provincia'},
                },
            }
            : {},
        uks: includeUnique ? {nombre_unico: ['nombre']} : {},
        validators: [],
    };
    return cloned;
}

const V2_POSTGRES_STORAGE = {
    entities: {
        zonas: {
            checks: {
                zonas_prioridad_positiva_chk: {
                    definition: 'CHECK ((prioridad > 0))',
                    columns: ['prioridad'],
                },
            },
        },
    },
};

test('padel verify-migrations entrypoint is safe to import and passes on real padel migrations and schema', async () => {
    const {stdout: safeImport} = await execFileAsync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            "const m = await import('./dist/verify-migrations.js'); console.log(typeof m.verifyPadelMigrations, typeof m.runPadelVerifyMigrationsCli);",
        ],
        {
            env: {
                PATH: process.env['PATH'] ?? '',
                PGHOST: '127.0.0.1',
                PGPORT: '1',
            },
        },
    );
    assert.equal(safeImport.trim(), 'function function');

    const trackedScratchDatabases = [];
    const result = await verifyPadelMigrations();
    assert.equal(
        result.ok,
        true,
        result.ok ? '' : `${result.kind}: ${result.message}\n${result.kind === 'diff' ? result.diff : (result.details ?? '')}`,
    );
    assert.equal(result.schema, 'ssot');
    assert.deepEqual(result.upgradeMigrations, ['0001_initial']);
    assert.equal(result.diff, '');
    assert.equal(result.scratchDatabases.length, 2);
    trackedScratchDatabases.push(...result.scratchDatabases);

    const {stdout} = await execFileAsync(process.execPath, ['./dist/verify-migrations.js']);
    assert.match(stdout, /Migration verification passed for schema "ssot"/);

    const admin = await connectPostgres({...databaseSettings.database, ...databaseSettings.initialUser});
    try {
        const leftover = await admin.query(
            `SELECT datname FROM pg_database WHERE datname = ANY($1::text[])`,
            [trackedScratchDatabases],
        );
        assert.deepEqual(leftover.rows, []);
    } finally {
        await admin.close();
    }
});

test('padel v1 -> v2 verification via git tag passes on correct migration and fails reporting missing FK, UNIQUE, and CHECK constraints on defective migration', async t => {
    const workRoot = await mkdtemp(join(tmpdir(), 'padel-migration-verify-'));
    t.after(async () => {
        await rm(workRoot, {recursive: true, force: true});
    });

    const repoDir = join(workRoot, 'repo');
    const migDir = join(repoDir, 'migrations');
    await cp(resolve('migrations'), migDir, {recursive: true});

    await git(repoDir, 'init', '-b', 'main');
    await git(repoDir, 'add', '.');
    await git(repoDir, 'commit', '-m', 'padel v1 (0001_initial)');
    await git(repoDir, 'tag', 'v1');

    // Write the target v2 SSOT module (adds zonas table, clubes.zona FK, zonas UNIQUE, horarios CHECK).
    const v2Snapshot = buildV2Snapshot({includeFk: true, includeUnique: true});
    const v2SsotModulePath = join(workRoot, 'v2-system.mjs');
    await writeFile(
        v2SsotModulePath,
        [
            `export const ssot = ${JSON.stringify(v2Snapshot)};`,
            `export const sqlMapping = ${JSON.stringify(sqlMapping)};`,
            `export const postgresStorage = ${JSON.stringify(V2_POSTGRES_STORAGE)};`,
            '',
        ].join('\n'),
    );
    const v2TargetSsot = unwrap(decodeSqlSsot(v2Snapshot, sqlMapping, V2_POSTGRES_STORAGE, databaseSettings.database.schema));

    // --- Case 1: Correct v1 -> v2 migration ---
    const draftCorrect = join(workRoot, 'draft-correct.json');
    unwrap(await inferSsotMigration(v2TargetSsot, databaseSettings, migDir, '0002_add_zonas_and_horario_check', draftCorrect));
    unwrap(await generateSsotMigration(v2TargetSsot, databaseSettings, migDir, draftCorrect, {}));

    await git(repoDir, 'add', '.');
    await git(repoDir, 'commit', '-m', 'padel v2 correct migration');
    await git(repoDir, 'tag', 'v2');

    // Keep an uncommitted file in the repo to verify git archive never mutates the working tree.
    const dirtyFile = join(repoDir, 'local-notes.txt');
    await writeFile(dirtyFile, 'untouched\n');
    const headBefore = (await git(repoDir, 'rev-parse', 'HEAD')).stdout.trim();

    const okResult = await verifyPadelMigrations({
        migrationsDir: migDir,
        fromRef: 'v1',
        ssotModule: v2SsotModulePath,
    });
    assert.equal(
        okResult.ok,
        true,
        okResult.ok ? '' : `${okResult.kind}: ${okResult.message}\n${okResult.kind === 'diff' ? okResult.diff : (okResult.details ?? '')}`,
    );
    assert.equal(okResult.fromRef, 'v1');
    assert.deepEqual(okResult.sourceMigrations, ['0001_initial']);
    assert.deepEqual(okResult.upgradeMigrations, ['0002_add_zonas_and_horario_check']);

    const trackedScratchDatabases = [...okResult.scratchDatabases];
    assert.equal(okResult.scratchDatabases.length, 2);

    // Also run via padel CLI entrypoint with --from v1 (working tree vs SSOT) and --from v1 --to v2 (tag to tag).
    const cliOk = await execFileAsync(process.execPath, [
        './dist/verify-migrations.js',
        '--from',
        'v1',
        '--directory',
        migDir,
        '--ssot',
        v2SsotModulePath,
    ]);
    assert.match(cliOk.stdout, /Migration verification passed/);
    assert.match(cliOk.stdout, /v1 \(1 base\) -> working-tree \(\+1 upgraded\)/);

    const cliTagToTag = await execFileAsync(process.execPath, [
        './dist/verify-migrations.js',
        '--from',
        'v1',
        '--to',
        'v2',
        '--directory',
        migDir,
    ]);
    assert.match(cliTagToTag.stdout, /Migration verification passed/);
    assert.match(cliTagToTag.stdout, /v1 \(1 base\) -> v2 \(\+1 upgraded\) vs clean catalog-state/);

    // Working repo was never mutated.
    assert.equal((await git(repoDir, 'rev-parse', 'HEAD')).stdout.trim(), headBefore);
    assert.equal(await readFile(dirtyFile, 'utf8'), 'untouched\n');

    // --- Case 2: Defective v1 -> v2 migration omitting FK, UNIQUE, and CHECK constraints ---
    const defectiveRepoDir = join(workRoot, 'repo-defective');
    const defectiveMigDir = join(defectiveRepoDir, 'migrations');
    await cp(resolve('migrations'), defectiveMigDir, {recursive: true});

    await git(defectiveRepoDir, 'init', '-b', 'main');
    await git(defectiveRepoDir, 'add', '.');
    await git(defectiveRepoDir, 'commit', '-m', 'padel v1 (0001_initial)');
    await git(defectiveRepoDir, 'tag', 'v1');

    const defectiveSnapshot = buildV2Snapshot({includeFk: false, includeUnique: false});
    const defectiveTargetSsot = unwrap(decodeSqlSsot(defectiveSnapshot, sqlMapping, undefined, databaseSettings.database.schema));
    const draftDefective = join(workRoot, 'draft-defective.json');
    unwrap(await inferSsotMigration(defectiveTargetSsot, databaseSettings, defectiveMigDir, '0002_add_zonas_missing_constraints', draftDefective));
    unwrap(await generateSsotMigration(defectiveTargetSsot, databaseSettings, defectiveMigDir, draftDefective, {}));

    // Confirm that migration:apply itself succeeds on the defective catalog (proving verify complements apply!).
    const checkScratch = createPostgresScratch({...databaseSettings.database, ...databaseSettings.initialUser}, []);
    const checkHandle = unwrap(await checkScratch.create('clean-target'));
    try {
        const scratchSettings = {
            ...databaseSettings,
            database: {...databaseSettings.database, database: checkHandle.id},
        };
        const defectiveCatalog = unwrap(await readStoredCatalog(defectiveMigDir));
        unwrap(await applyMigrations(defectiveMigDir, defectiveCatalog, scratchSettings));
    } finally {
        unwrap(await checkScratch.destroy(checkHandle));
    }

    // Now run migration verification against the real v2 SSOT: must FAIL with exit 1 and report all missing constraints!
    await assert.rejects(
        execFileAsync(process.execPath, [
            './dist/verify-migrations.js',
            '--from',
            'v1',
            '--directory',
            defectiveMigDir,
            '--ssot',
            v2SsotModulePath,
        ]),
        error => {
            assert.equal(error.code, 1, `Expected exit code 1, got ${error.code}\nstderr:\n${error.stderr}`);
            assert.match(error.stderr, /Migration verification FAILED/);
            assert.match(error.stderr, /zonas_provincia_fkey/);
            assert.match(error.stderr, /FOREIGN KEY/);
            assert.match(error.stderr, /zonas_nombre_unico_key/);
            assert.match(error.stderr, /UNIQUE/);
            assert.match(error.stderr, /zonas_prioridad_positiva_chk/);
            assert.match(error.stderr, /CHECK/);
            return true;
        },
    );

    const defectiveResult = await verifyPadelMigrations({
        migrationsDir: defectiveMigDir,
        fromRef: 'v1',
        ssotModule: v2SsotModulePath,
    });
    assert.equal(defectiveResult.ok, false);
    assert.equal(defectiveResult.kind, 'diff');
    assert.equal(defectiveResult.scratchDatabases.length, 2);
    trackedScratchDatabases.push(...defectiveResult.scratchDatabases);

    // Verify no orphaned scratch databases from these verification runs were leaked in PostgreSQL.
    const admin = await connectPostgres({...databaseSettings.database, ...databaseSettings.initialUser});
    try {
        const leftover = await admin.query(
            `SELECT datname FROM pg_database WHERE datname = ANY($1::text[])`,
            [trackedScratchDatabases],
        );
        assert.deepEqual(leftover.rows, []);
    } finally {
        await admin.close();
    }
});
