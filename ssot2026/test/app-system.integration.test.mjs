import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import express from 'express';
import {Pool} from 'pg';
import {
    boxType,
    captureSystemSnapshot,
    completeCoreField,
    defineEntities,
    defineEntity,
    defineRecord,
    defineTypes,
    notParsed,
    parsed,
    sqlTypes,
    withRecords,
} from 'system-definition';
import {
    createPostgresScratch,
    decodeSqlSsot,
    generateCreate,
    projectSsotSchema,
    quotePgIdentifier as quote,
} from '@system-definition/postgres-migrations';
import {
    ApiFailure,
    baseInputConstraints,
    baseTypeBehaviours,
    baseTypeDefs,
    createAdmin,
    databaseConfig,
    databaseSettings,
    defineAppSystem,
    loadExamples,
    principal,
    readObject,
    requireUser,
    SqlValidationFailure,
    startServer,
} from 'ssot2026';

const value = result => { if (!result.ok) throw new Error(JSON.stringify(result.problems)); return result.value; };

test('PostgreSQL: startServer, createAdmin, loadExamples and extraRoutes work with a custom AppSystem and schema', {timeout: 60000}, async t => {
    const schema = 'custom_ssot';
    const statusValues = ['open', 'closed'];
    const customTypeDefs = {
        ...baseTypeDefs,
        status: {tsType: boxType(), values: statusValues},
        isoDate: {tsType: boxType()},
    };
    const constraints = {
        ...baseInputConstraints,
        status: {minLength: null, maxLength: null, options: statusValues},
        isoDate: {minLength: 10, maxLength: 10},
    };
    const types = defineTypes({
        types: customTypeDefs,
        behaviours: {
            ...baseTypeBehaviours,
            status: {
                check: v => typeof v === 'string' && statusValues.includes(v),
                deserialize: text => statusValues.includes(text) ? parsed(text) : notParsed('type.status'),
                serialize: v => v,
            },
            isoDate: {
                check: v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v),
                deserialize: text => /^\d{4}-\d{2}-\d{2}$/.test(text) ? parsed(text) : notParsed('type.isoDate'),
                serialize: v => v,
            },
        },
        completeField: (fieldDef, name) => ({
            ...completeCoreField(fieldDef, name),
            isName: fieldDef.isName ?? false,
            label: fieldDef.label ?? name,
            description: fieldDef.description ?? '',
            maxLength: fieldDef.maxLength ?? 100,
            readable: fieldDef.readable ?? true,
            visible: fieldDef.visible ?? true,
            writable: fieldDef.writable ?? true,
            inputName: fieldDef.inputName ?? name,
            inputType: fieldDef.inputType ?? fieldDef.type,
            inputConstraints: constraints[fieldDef.inputType ?? fieldDef.type],
            transform: fieldDef.transform ?? null,
            onCreate: fieldDef.onCreate ?? null,
            onUpdate: fieldDef.onUpdate ?? null,
            onPasswordChange: fieldDef.onPasswordChange ?? null,
        }),
    });
    const account = defineRecord(types, {
        id: {type: 'text', nullable: false, writable: false, visible: false, onCreate: 'uuid'},
        usuario: {type: 'text', label: 'Usuario', nullable: false, transform: 'username'},
        contrasena_hash: {type: 'text', nullable: false, readable: false, inputName: 'contrasena', inputType: 'password', transform: 'password'},
        recuperacion_hashes: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'empty-array', onPasswordChange: 'empty-array'},
        version_sesion: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'uuid', onUpdate: 'uuid'},
    });
    const item = defineRecord(types, {
        code: {type: 'text', label: 'Código'},
        title: {type: 'text', label: 'Título', isName: true},
        due: {type: 'isoDate', label: 'Vencimiento'},
        status: {type: 'status', label: 'Estado', nullable: false},
    });
    const context = withRecords(types, {account, item});
    const accounts = defineEntity(context, {name: 'accounts', record: 'account', pk: ['id'], uks: {usuario_unico: ['usuario']}});
    const items = defineEntity(context, {name: 'items', record: 'item', pk: ['code']});
    const entities = defineEntities({accounts, items});
    const sqlMapping = {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
        status: sqlTypes.text,
        isoDate: sqlTypes.date,
    };
    const customSystem = defineAppSystem({
        context,
        entities,
        entityLabels: {accounts: 'Cuentas', items: 'Ítems'},
        authenticationEntity: 'accounts',
        sqlMapping,
        schema,
    });
    const snapshot = value(captureSystemSnapshot(context, {systemId: 'custom-test', entities, records: context.records}));

    const scratch = createPostgresScratch({...databaseSettings.database, ...databaseSettings.initialUser}, [schema]);
    const handle = value(await scratch.create('custom-system'));
    const dataDir = await mkdtemp(join(tmpdir(), 'ssot-custom-tab-'));
    let pool;
    let started;
    t.after(async () => {
        await started?.close();
        await pool?.end();
        await rm(dataDir, {recursive: true, force: true});
        value(await scratch.destroy(handle));
    });

    const desired = value(projectSsotSchema(value(decodeSqlSsot(snapshot, sqlMapping)), schema));
    for (const sql of value(generateCreate(desired)).statements) await handle.session.query(sql.text, sql.values);
    await handle.session.query(`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${quote(databaseSettings.appUser.user)}`, []);
    await handle.session.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${quote(schema)} TO ${quote(databaseSettings.appUser.user)}`, []);

    const config = {...databaseConfig, database: handle.id};
    if (config.connectionString) {
        const url = new URL(config.connectionString);
        url.pathname = '/' + handle.id;
        config.connectionString = url.toString();
    }
    pool = new Pool(config);

    const password = 'custom-system-long-password';
    const createdAdmin = await createAdmin(customSystem, {pool, credentials: {username: 'custom-admin', password}});
    assert.equal(createdAdmin.created, true);
    assert.equal(createdAdmin.usuario, 'custom-admin');

    await writeFile(join(dataDir, 'items.tab'), 'code|title|due|status\nI1|Primero|2026-11-30|open\nI2|Segundo|\\N|closed\n');
    assert.equal(await loadExamples(customSystem, dataDir, {pool}), 2);

    started = await startServer(customSystem, {
        pool,
        port: 0,
        host: '127.0.0.1',
        jwtSecret: 'custom-system-integration-secret-32-bytes',
        extraRoutes: (app, db, auth) => {
            app.get('/api/custom/summary', requireUser(auth), async (_req, res) => {
                const {rows} = await db.query(`SELECT count(*)::int AS total FROM ${quote(schema)}."items"`);
                res.json({user: principal(res).usuario, total: rows[0].total});
            });
            app.post('/api/custom/check', requireUser(auth), express.json(), (req, _res) => {
                readObject(req.body, ['code']);
                throw new ApiFailure(409, 'Ya procesado.');
            });
        },
    });
    const base = `http://127.0.0.1:${started.port}`;

    assert.equal((await fetch(`${base}/api/custom/summary`)).status, 401);
    assert.equal((await fetch(`${base}/api/custom/check`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code: 'I1'})})).status, 401);

    const login = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({usuario: 'custom-admin', contrasena: password}),
    });
    assert.equal(login.status, 200);
    const {token} = await login.json();
    const headers = {'Content-Type': 'application/json', Authorization: `Bearer ${token}`};

    const summary = await fetch(`${base}/api/custom/summary`, {headers});
    assert.equal(summary.status, 200);
    assert.deepEqual(await summary.json(), {user: 'custom-admin', total: 2});

    const badCheck = await fetch(`${base}/api/custom/check`, {method: 'POST', headers, body: JSON.stringify({})});
    assert.equal(badCheck.status, 400);
    const conflictCheck = await fetch(`${base}/api/custom/check`, {method: 'POST', headers, body: JSON.stringify({code: 'I1'})});
    assert.equal(conflictCheck.status, 409);
    assert.deepEqual(await conflictCheck.json(), {error: 'Ya procesado.'});

    const itemsResponse = await fetch(`${base}/api/entities/items`, {headers});
    assert.equal(itemsResponse.status, 200);
    const itemsBody = await itemsResponse.json();
    assert.equal(itemsBody.rows.length, 2);
    assert.equal(itemsBody.rows[0].code, 'I1');
    assert.equal(itemsBody.rows[0].due, '2026-11-30');
    assert.equal(itemsBody.rows[1].due, null);

    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {ok: true});

    // Real pg.Pool and checked-out PoolClient validate SQL before reaching PostgreSQL
    await assert.rejects(
        started.pool.query(`SELECT * FROM ${quote(schema)}."items" a JOIN ${quote(schema)}."items" b ON a.status = b.status`),
        error => error instanceof SqlValidationFailure && error.errors[0].rule === 'join-no-pk',
    );
    const client = await started.pool.connect();
    try {
        await assert.rejects(
            client.query(`SELECT * FROM ${quote(schema)}."items" a CROSS JOIN ${quote(schema)}."accounts" b`),
            error => error instanceof SqlValidationFailure && error.errors[0].rule === 'cross-join',
        );
        const allowed = await client.query(
            `SELECT a.code, b.usuario FROM ${quote(schema)}."items" a CROSS JOIN ${quote(schema)}."accounts" b /* allow-cross-join "verificación" */ ORDER BY a.code`,
        );
        assert.equal(allowed.rows.length, 2);
    } finally {
        client.release();
    }
});
