import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import express from 'express';
import {boxType, completeCoreField, defineEntities, defineEntity, defineRecord, defineTypes, notParsed, parsed, sqlTypes, withRecords} from 'system-definition';
import {
    ApiFailure,
    baseInputConstraints,
    baseTypeBehaviours,
    baseTypeDefs,
    createApp,
    createAuthentication,
    defineAppSystem,
    principal,
    readObject,
    registerEntityApi,
    requireUser,
    startServer,
} from 'ssot2026';
import {exampleSystem} from '../dist/backend/system.js';
import {entityResult} from './helpers/entity-result.mjs';

const secret = 'app-system-test-secret-with-at-least-32-bytes';

function createCustomSystem(schema = 'custom_app') {
    const statusValues = ['open', 'closed'];
    const customTypeDefs = {
        ...baseTypeDefs,
        status: {tsType: boxType(), values: statusValues},
        isoDate: {tsType: boxType()},
    };
    const statusBehaviour = {
        check: value => typeof value === 'string' && statusValues.includes(value),
        deserialize: text => statusValues.includes(text) ? parsed(text) : notParsed('type.status'),
        serialize: value => value,
    };
    const isoDateBehaviour = {
        check: value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value),
        deserialize: text => /^\d{4}-\d{2}-\d{2}$/.test(text) ? parsed(text) : notParsed('type.isoDate'),
        serialize: value => value,
    };
    const constraints = {
        ...baseInputConstraints,
        status: {minLength: null, maxLength: null, options: statusValues},
        isoDate: {minLength: 10, maxLength: 10},
    };
    const types = defineTypes({
        types: customTypeDefs,
        behaviours: {...baseTypeBehaviours, status: statusBehaviour, isoDate: isoDateBehaviour},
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
    return defineAppSystem({
        context,
        entities,
        entityLabels: {accounts: 'Cuentas', items: 'Ítems'},
        authenticationEntity: 'accounts',
        sqlMapping: {
            text: sqlTypes.text,
            integer: sqlTypes.integer,
            boolean: sqlTypes.boolean,
            posInteger: sqlTypes.integer,
            password: sqlTypes.text,
            status: sqlTypes.text,
            isoDate: sqlTypes.date,
        },
        schema,
    });
}

test('entrypoints and package exports do not execute side effects on import', () => {
    const script = `
        const pkg = await import('ssot2026');
        const server = await import('./dist/backend/server.js');
        const createAdmin = await import('./dist/backend/create-admin.js');
        const loadExamples = await import('./dist/backend/load-examples.js');
        const database = await import('ssot2026/database');
        const required = [
            'defineAppSystem', 'startServer', 'createApp', 'loadTabData', 'loadExamples',
            'initializeUsers', 'createAdmin', 'createAuthentication', 'registerAuthApi',
            'requireUser', 'principal', 'registerEntityApi', 'registerEntityEvents',
            'ApiFailure', 'readObject', 'apiErrorHandler', 'createMigrationAuthoring',
            'databaseConfig', 'databaseSettings',
        ];
        const missing = required.filter(name => !(name in pkg));
        if (missing.length) throw new Error('Missing exports: ' + missing.join(', '));
        if (typeof server.startServer !== 'function') throw new Error('server.startServer missing');
        if (typeof createAdmin.createAdmin !== 'function') throw new Error('createAdmin.createAdmin missing');
        if (typeof loadExamples.loadExamples !== 'function') throw new Error('loadExamples.loadExamples missing');
        if (!database.databaseSettings || !database.databaseConfig) throw new Error('database export missing');
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        env: {PATH: process.env.PATH, PGHOST: '127.0.0.1', PGPORT: '1', JWT_SECRET: ''},
        encoding: 'utf8',
    });
    assert.equal(result.status, 0, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
});

test('extraRoutes registers custom routes enforced with requireUser and formatted by apiErrorHandler', async t => {
    const user = {id: 'u-1', usuario: 'tester', version_sesion: 'v-1'};
    const pool = {
        query: async sql => {
            if (sql.includes('WHERE "id" = $1')) return {rows: [user]};
            if (sql === 'SELECT 1') return {rows: [{'?column?': 1}]};
            throw new Error(`Unexpected SQL: ${sql}`);
        },
        connect: async () => { throw new Error('Unexpected connect'); },
        end: async () => {},
    };
    const started = await startServer(exampleSystem, {
        pool,
        port: 0,
        host: '127.0.0.1',
        jwtSecret: secret,
        initializeUsers: false,
        extraRoutes: (app, db, auth) => {
            const router = express.Router();
            router.use(express.json());
            router.post('/echo', requireUser(auth), async (req, res) => {
                const body = readObject(req.body, ['message']);
                if (typeof body['message'] !== 'string') throw new ApiFailure(400, 'El mensaje debe ser texto.');
                await db.query('SELECT 1');
                res.json({user: principal(res), message: body['message']});
            });
            router.get('/conflict', auth.requireUser, () => {
                throw new ApiFailure(409, 'Conflicto de dominio.');
            });
            app.use('/api/custom', router);
        },
    });
    t.after(() => started.close());
    const base = `http://127.0.0.1:${started.port}`;

    const anonymous = await fetch(`${base}/api/custom/echo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({message: 'hola'}),
    });
    assert.equal(anonymous.status, 401);
    assert.equal(typeof (await anonymous.json()).error, 'string');

    const {token} = await started.auth.issueToken(user);
    const authenticated = await fetch(`${base}/api/custom/echo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify({message: 'hola'}),
    });
    assert.equal(authenticated.status, 200);
    assert.deepEqual(await authenticated.json(), {user: {id: 'u-1', usuario: 'tester'}, message: 'hola'});

    const invalid = await fetch(`${base}/api/custom/echo`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify({message: 'hola', extra: true}),
    });
    assert.equal(invalid.status, 400);
    assert.equal(typeof (await invalid.json()).error, 'string');

    const conflict = await fetch(`${base}/api/custom/conflict`, {
        headers: {Authorization: `Bearer ${token}`},
    });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), {error: 'Conflicto de dominio.'});
});

test('a custom AppSystem runs without academic entities, using its own schema, types and auth entity', async t => {
    const customSystem = createCustomSystem('custom_app');
    const account = {id: 'acc-1', usuario: 'owner', version_sesion: 'v-1'};
    const queries = [];
    const pool = {
        query: async (sql, values) => {
            queries.push({sql, values});
            if (sql.includes('FROM "custom_app"."accounts"')) return {rows: [account]};
            if (sql.startsWith('WITH stats')) return entityResult([{code: 'T1', title: 'First', due: '2026-11-30', status: 'open'}]);
            return {rowCount: 1, rows: []};
        },
        connect: async () => { throw new Error('Unexpected connect'); },
    };
    const {app, auth} = createApp(customSystem, {pool, jwtSecret: secret});
    const server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const {token} = await auth.issueToken(account);
    const headers = {'Content-Type': 'application/json', Authorization: `Bearer ${token}`};

    const discovery = await fetch(`${base}/api/entities`, {headers});
    assert.equal(discovery.status, 200);
    assert.deepEqual(await discovery.json(), [
        {name: 'accounts', label: 'Cuentas'},
        {name: 'items', label: 'Ítems'},
    ]);

    assert.equal((await fetch(`${base}/api/entities/materias`, {headers})).status, 404);

    const listed = await fetch(`${base}/api/entities/items`, {headers});
    assert.equal(listed.status, 200);
    const body = await listed.json();
    assert.equal(body.name, 'items');
    assert.equal(body.label, 'Ítems');
    assert.deepEqual(body.rows, [{code: 'T1', title: 'First', due: '2026-11-30', status: 'open'}]);
    assert.deepEqual(body.columns.find(c => c.name === 'status').constraints.options, ['open', 'closed']);
    assert.ok(queries.some(q => q.sql.includes('FROM "custom_app"."items"')));

    const badDate = await fetch(`${base}/api/entities/items`, {
        method: 'POST', headers, body: JSON.stringify({code: 'T2', title: 'Bad', due: 'not-a-date', status: 'open'}),
    });
    assert.equal(badDate.status, 400);

    const created = await fetch(`${base}/api/entities/items`, {
        method: 'POST', headers, body: JSON.stringify({code: 'T2', title: 'Good', due: '2026-12-01', status: 'closed'}),
    });
    assert.equal(created.status, 204);
    assert.ok(queries.some(q => q.sql.startsWith('INSERT INTO "custom_app"."items"')));
});

test('authentication setup fails fast when authenticationEntity is missing required fields', () => {
    const custom = createCustomSystem('custom_app');
    const badSystem = {...custom, authenticationEntity: 'items'};
    assert.throws(() => createAuthentication(badSystem, {query: async () => ({rows: []})}, secret), /id, usuario, version_sesion/);
    const missingSystem = {...custom, authenticationEntity: 'missing'};
    assert.throws(() => createAuthentication(missingSystem, {query: async () => ({rows: []})}, secret), /no existe/);
    const missingLabelSystem = {...custom, entityLabels: {accounts: 'Cuentas'}};
    const auth = createAuthentication(custom, {query: async () => ({rows: []})}, secret);
    assert.throws(() => registerEntityApi(missingLabelSystem, express(), {query: async () => ({rows: []}), connect: async () => {}}, auth), /etiqueta/);
});
