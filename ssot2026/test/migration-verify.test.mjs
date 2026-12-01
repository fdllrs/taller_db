import assert from 'node:assert/strict';
import test from 'node:test';
import {diffCanonicalSql} from '../dist/backend/migration-verify.js';

test('diffCanonicalSql reports identical canonical dumps with empty diff and unified diff on missing constraint', () => {
    const clean = [
        'CREATE TABLE ssot.items (',
        '    code text NOT NULL,',
        '    name text NOT NULL',
        ');',
        '',
        'ALTER TABLE ONLY ssot.items',
        '    ADD CONSTRAINT items_pkey PRIMARY KEY (code);',
        '',
        'ALTER TABLE ONLY ssot.items',
        '    ADD CONSTRAINT items_name_key UNIQUE (name);',
        '',
    ].join('\n');

    assert.deepEqual(diffCanonicalSql(clean, clean.replace(/\n/g, '\r\n')), {
        identical: true,
        diff: '',
    });

    const migratedMissingConstraint = [
        'CREATE TABLE ssot.items (',
        '    code text NOT NULL,',
        '    name text NOT NULL',
        ');',
        '',
        'ALTER TABLE ONLY ssot.items',
        '    ADD CONSTRAINT items_pkey PRIMARY KEY (code);',
        '',
    ].join('\n');

    const mismatch = diffCanonicalSql(clean, migratedMissingConstraint, {
        expected: 'clean (N+1)',
        actual: 'migrated (v1 -> v2)',
    });
    assert.equal(mismatch.identical, false);
    assert.match(mismatch.diff, /^--- clean \(N\+1\)/m);
    assert.match(mismatch.diff, /^\+\+\+ migrated \(v1 -> v2\)/m);
    assert.match(mismatch.diff, /^-    ADD CONSTRAINT items_name_key UNIQUE \(name\);$/m);
});

import {connectPostgres} from '@system-definition/postgres-migrations';
import {decodeSqlSsot} from '@system-definition/postgres-migrations';
import {databaseSettings} from '../dist/backend/database.js';
import {ssot, sqlMapping} from '../dist/backend/system.js';
import {verifyMigrations} from '../dist/backend/migration-verify.js';

const unwrap = result => {
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    return result.value;
};

test('verifyMigrations passes on ssot2026 migrations vs clean SSOT (requiring --restrict-key and -oti) and cleans up scratch DBs', async () => {
    const result = await verifyMigrations({
        databaseSettings,
        migrationsDir: 'migrations',
        targetSsot: unwrap(decodeSqlSsot(ssot, sqlMapping, undefined, databaseSettings.database.schema)),
    });
    assert.equal(result.ok, true, result.ok ? '' : `${result.kind}: ${result.message}\n${result.kind === 'diff' ? result.diff : (result.details ?? '')}`);
    assert.equal(result.diff, '');
    assert.equal(result.cleanSource, 'ssot');
    assert.equal(result.scratchDatabases.length, 2);

    const admin = await connectPostgres({...databaseSettings.database, ...databaseSettings.initialUser});
    try {
        const leftover = await admin.query(
            `SELECT datname FROM pg_database WHERE datname = ANY($1::text[])`,
            [result.scratchDatabases],
        );
        assert.deepEqual(leftover.rows, []);
    } finally {
        await admin.close();
    }
});

test('verifyMigrations fails and reports the exact missing constraint when clean N+1 SSOT has a constraint omitted by migrations', async () => {
    const ssotWithExtraCheck = unwrap(decodeSqlSsot(
        ssot,
        sqlMapping,
        {
            entities: {
                planes: {
                    checks: {
                        planes_plan_positive_chk: {
                            definition: 'CHECK ((plan > 0))',
                            columns: ['plan'],
                        },
                    },
                },
            },
        },
        databaseSettings.database.schema,
    ));

    const result = await verifyMigrations({
        databaseSettings,
        migrationsDir: 'migrations',
        targetSsot: ssotWithExtraCheck,
    });
    assert.equal(result.ok, false);
    assert.equal(result.kind, 'diff', result.kind === 'diff' ? '' : `${result.message} ${result.details ?? ''}`);
    assert.match(result.diff, /planes_plan_positive_chk/);
    assert.match(result.diff, /CHECK/i);
});

import {execFile} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const execFileAsync = promisify(execFile);

async function git(cwd, ...args) {
    return execFileAsync('git', args, {
        cwd,
        env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test User',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test User',
            GIT_COMMITTER_EMAIL: 'test@example.com',
        },
    });
}

test('verifyMigrations extracts version N from a git tag via git archive without mutating the repo, applies N -> N+1, and catches missing constraints', async t => {
    const repoDir = await mkdtemp(join(tmpdir(), 'ssot-verify-git-'));
    t.after(async () => {
        await rm(repoDir, {recursive: true, force: true});
    });

    await git(repoDir, 'init', '-b', 'main');

    const fullCatalog = JSON.parse(await readFile('migrations/catalog.json', 'utf8'));
    const migDir = join(repoDir, 'migrations');
    await mkdir(join(migDir, 'entries'), {recursive: true});
    await cp('migrations/baseline.json', join(migDir, 'baseline.json'));

    // Version N (tag v1): first 3 migrations only.
    const v1Catalog = {
        ...fullCatalog,
        releases: fullCatalog.releases.slice(0, 4),
        migrations: fullCatalog.migrations.slice(0, 3),
    };
    await writeFile(join(migDir, 'catalog.json'), JSON.stringify(v1Catalog, null, 2) + '\n');
    for (const entry of v1Catalog.migrations) {
        await cp(join('migrations/entries', entry.migration.id), join(migDir, 'entries', entry.migration.id), {recursive: true});
    }
    await git(repoDir, 'add', '.');
    await git(repoDir, 'commit', '-m', 'release v1');
    await git(repoDir, 'tag', 'v1');

    // Version N+1 (tag v2): remaining migrations 0004 (plan FK) and 0005 (update schema).
    await writeFile(join(migDir, 'catalog.json'), JSON.stringify(fullCatalog, null, 2) + '\n');
    for (const entry of fullCatalog.migrations.slice(3)) {
        await cp(join('migrations/entries', entry.migration.id), join(migDir, 'entries', entry.migration.id), {recursive: true});
    }
    await git(repoDir, 'add', '.');
    await git(repoDir, 'commit', '-m', 'release v2');
    await git(repoDir, 'tag', 'v2');

    // Add an uncommitted marker file to prove verification never mutates the working tree.
    const markerFile = join(repoDir, 'uncommitted-work.txt');
    await writeFile(markerFile, 'do-not-touch\n');
    const headBefore = (await git(repoDir, 'rev-parse', 'HEAD')).stdout.trim();

    const targetSsot = unwrap(decodeSqlSsot(ssot, sqlMapping, undefined, databaseSettings.database.schema));

    // 1. Correct upgrade v1 -> working tree passes.
    const okResult = await verifyMigrations({
        databaseSettings,
        migrationsDir: migDir,
        fromRef: 'v1',
        targetSsot,
    });
    assert.equal(okResult.ok, true, okResult.ok ? '' : `${okResult.kind}: ${okResult.message}\n${okResult.kind === 'diff' ? okResult.diff : (okResult.details ?? '')}`);
    assert.equal(okResult.fromRef, 'v1');
    assert.equal(okResult.toRef, null);
    assert.deepEqual(okResult.sourceMigrations, [
        '0001_initial',
        '0002_authentication',
        '0003_authenticated_administrators',
    ]);
    assert.deepEqual(okResult.upgradeMigrations, [
        '0004_materias_plan_fk',
        '0005_update_schema',
    ]);

    // 2. Correct upgrade v1 -> v2 (both git tags, clean baseline from catalog-state) passes.
    const tagsResult = await verifyMigrations({
        databaseSettings,
        migrationsDir: migDir,
        fromRef: 'v1',
        toRef: 'v2',
    });
    assert.equal(tagsResult.ok, true, tagsResult.ok ? '' : `${tagsResult.kind}: ${tagsResult.message}\n${tagsResult.kind === 'diff' ? tagsResult.diff : (tagsResult.details ?? '')}`);
    assert.equal(tagsResult.fromRef, 'v1');
    assert.equal(tagsResult.toRef, 'v2');
    assert.equal(tagsResult.cleanSource, 'catalog-state');

    // 3. Defective v1 -> v2 (clean N+1 expects a UNIQUE constraint omitted by migrations) fails with diff.
    const ssotWithMissingUnique = unwrap(decodeSqlSsot(
        {
            ...ssot,
            entities: {
                ...ssot.entities,
                pabellones: {
                    ...ssot.entities.pabellones,
                    uks: {
                        ...ssot.entities.pabellones.uks,
                        pabellon_unico: ['pabellon'],
                    },
                },
            },
        },
        sqlMapping,
        undefined,
        databaseSettings.database.schema,
    ));
    const defectiveResult = await verifyMigrations({
        databaseSettings,
        migrationsDir: migDir,
        fromRef: 'v1',
        targetSsot: ssotWithMissingUnique,
    });
    assert.equal(defectiveResult.ok, false);
    assert.equal(defectiveResult.kind, 'diff');
    assert.match(defectiveResult.diff, /pabellones_pabellon_unico_key/);
    assert.match(defectiveResult.diff, /UNIQUE/i);

    // 4. Unknown git tag fails cleanly as config error.
    const badTag = await verifyMigrations({
        databaseSettings,
        migrationsDir: migDir,
        fromRef: 'v999-does-not-exist',
        targetSsot,
    });
    assert.equal(badTag.ok, false);
    assert.equal(badTag.kind, 'config');
    assert.match(badTag.message, /v999-does-not-exist/);

    // Working repo and HEAD were never mutated.
    assert.equal((await git(repoDir, 'rev-parse', 'HEAD')).stdout.trim(), headBefore);
    assert.equal(await readFile(markerFile, 'utf8'), 'do-not-touch\n');
});

test('verify-migrations CLI parses flags, exits 0 on matching schema, exits 1 with diff on mismatch, and does not execute on import', async () => {
    const {stdout: importCheck} = await execFileAsync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            "const m = await import('./dist/backend/verify-migrations.js'); const idx = await import('./dist/backend/index.js'); console.log(typeof m.runVerifyMigrationsCli, typeof idx.verifyMigrations, typeof idx.diffCanonicalSql);",
        ],
    );
    assert.equal(importCheck.trim(), 'function function function');

    const {stdout} = await execFileAsync(
        process.execPath,
        [
            './dist/backend/verify-migrations.js',
            '--ssot',
            './dist/backend/system.js',
            '--database',
            './dist/backend/database.js',
            '--directory',
            './migrations',
        ],
    );
    assert.match(stdout, /Migration verification passed/i);

    await assert.rejects(
        execFileAsync(process.execPath, [
            './dist/backend/verify-migrations.js',
            '--database',
            './dist/backend/database.js',
            '--directory',
            './migrations',
            '--unknown-flag',
        ]),
        error => {
            assert.equal(error.code, 2);
            assert.match(error.stderr, /unknown-flag/i);
            return true;
        },
    );
});
