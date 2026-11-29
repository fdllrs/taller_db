import assert from 'node:assert/strict';
import test from 'node:test';
import {boxType, completeCoreField, defineEntities, defineEntity, defineRecord, defineTypes, notParsed, parsed, sqlTypes, withRecords} from 'system-definition';
import {
    ApiFailure,
    baseInputConstraints,
    baseTypeBehaviours,
    baseTypeDefs,
    createApp,
    createAuthentication,
    defineAppSystem,
    requireAdmin,
    requireUser,
    verifyPassword,
    withDatabaseTimezone,
} from 'ssot2026';
import {exampleSystem} from '../dist/backend/system.js';
import {entityResult} from './helpers/entity-result.mjs';

const secret = 'capabilities-test-secret-with-at-least-32-bytes';

function createSystemWithOptions(options = {}) {
    const types = defineTypes({
        types: baseTypeDefs,
        behaviours: baseTypeBehaviours,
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
            inputConstraints: baseInputConstraints[fieldDef.inputType ?? fieldDef.type],
            transform: fieldDef.transform ?? null,
            onCreate: fieldDef.onCreate ?? null,
            onUpdate: fieldDef.onUpdate ?? null,
            onPasswordChange: fieldDef.onPasswordChange ?? null,
        }),
    });
    const usuario = defineRecord(types, {
        id: {type: 'text', nullable: false, writable: false, visible: false, onCreate: 'uuid'},
        usuario: {type: 'text', label: 'Usuario', nullable: false, transform: 'username'},
        contrasena_hash: {type: 'text', nullable: false, readable: false, inputName: 'contrasena', inputType: 'password', transform: 'password'},
        recuperacion_hashes: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'empty-array', onPasswordChange: 'empty-array'},
        version_sesion: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'uuid', onUpdate: 'uuid'},
    });
    const administrador = defineRecord(types, {
        usuario: {type: 'text', label: 'Usuario'},
    });
    const staffMember = defineRecord(types, {
        login: {type: 'text', label: 'Login'},
    });
    const item = defineRecord(types, {
        code: {type: 'text', label: 'Código'},
        title: {type: 'text', label: 'Título', isName: true},
    });
    const context = withRecords(types, {usuario, administrador, staffMember, item});
    const usuarios = defineEntity(context, {name: 'usuarios', record: 'usuario', pk: ['id'], uks: {usuario_unico: ['usuario']}});
    const administradores = defineEntity(context, {
        name: 'administradores',
        record: 'administrador',
        pk: ['usuario'],
        fks: {usuario: {entity: 'usuarios', fields: ['usuario']}},
    });
    const staff = defineEntity(context, {
        name: 'staff',
        record: 'staffMember',
        pk: ['login'],
        fks: {usuario: {entity: 'usuarios', fields: {login: 'usuario'}}},
    });
    const items = defineEntity(context, {name: 'items', record: 'item', pk: ['code']});
    const entities = defineEntities({usuarios, administradores, staff, items});
    return defineAppSystem({
        context,
        entities,
        entityLabels: {usuarios: 'Usuarios', administradores: 'Administradores', staff: 'Staff', items: 'Ítems'},
        authenticationEntity: 'usuarios',
        sqlMapping: {
            text: sqlTypes.text,
            integer: sqlTypes.integer,
            boolean: sqlTypes.boolean,
            posInteger: sqlTypes.integer,
            password: sqlTypes.text,
        },
        schema: 'app_test',
        ...options,
    });
}

async function startCustomApp(t, system, pool, extraRoutes) {
    const {app, auth} = createApp(system, {pool, jwtSecret: secret, ...(extraRoutes ? {extraRoutes} : {})});
    const server = await new Promise(resolve => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    return {app, auth, base};
}

test('ApiFailure serializes optional codigo without altering errors that omit it', async t => {
    const user = {id: 'u-1', usuario: 'tester', version_sesion: 'v-1'};
    const pool = {
        query: async () => ({rows: [user]}),
        connect: async () => { throw new Error('Unexpected connect'); },
    };
    const {base, auth} = await startCustomApp(t, exampleSystem, pool, (app, _db, authInstance) => {
        app.get('/api/test/plain', () => {
            throw new ApiFailure(409, 'Conflicto simple.');
        });
        app.get('/api/test/coded', () => {
            throw new ApiFailure(409, 'Ese horario ya está ocupado.', [], 'horario_ocupado');
        });
        app.get('/api/test/coded-options', () => {
            throw new ApiFailure(404, 'No encontrado.', {codigo: 'recurso_inexistente'});
        });
        app.get('/api/test/problems-and-code', () => {
            const problems = [{field: 'hora', messageKey: 'field.notOfItsType', severity: 'blocking', details: {type: 'time'}}];
            throw new ApiFailure(400, 'Parámetros inválidos.', problems, 'parametros_invalidos');
        });
        app.get('/api/test/protected', requireUser(authInstance), (_req, res) => {
            res.json({ok: true});
        });
    });

    const plain = await fetch(`${base}/api/test/plain`);
    assert.equal(plain.status, 409);
    const plainBody = await plain.json();
    assert.deepEqual(plainBody, {error: 'Conflicto simple.'});
    assert.equal(Object.hasOwn(plainBody, 'codigo'), false);

    const coded = await fetch(`${base}/api/test/coded`);
    assert.equal(coded.status, 409);
    assert.deepEqual(await coded.json(), {error: 'Ese horario ya está ocupado.', codigo: 'horario_ocupado'});

    const codedOptions = await fetch(`${base}/api/test/coded-options`);
    assert.equal(codedOptions.status, 404);
    assert.deepEqual(await codedOptions.json(), {error: 'No encontrado.', codigo: 'recurso_inexistente'});

    const withProblems = await fetch(`${base}/api/test/problems-and-code`);
    assert.equal(withProblems.status, 400);
    assert.deepEqual(await withProblems.json(), {
        error: 'Parámetros inválidos.',
        problems: [{field: 'hora', messageKey: 'field.notOfItsType', severity: 'blocking', details: {type: 'time'}}],
        codigo: 'parametros_invalidos',
    });

    const unauthenticated = await fetch(`${base}/api/test/protected`);
    assert.equal(unauthenticated.status, 401);
    const unauthBody = await unauthenticated.json();
    assert.equal(typeof unauthBody.error, 'string');
    assert.equal(unauthBody.codigo, 'sin_sesion');

    const {token} = await auth.issueToken(user);
    const authorized = await fetch(`${base}/api/test/protected`, {headers: {Authorization: `Bearer ${token}`}});
    assert.equal(authorized.status, 200);
});

test('configured administrators table restricts CRUD, delete-check, bulk-delete and /api/events with 403 no_autorizado', async t => {
    const system = createSystemWithOptions({administrators: {entity: 'administradores'}});
    const adminUser = {id: 'u-admin', usuario: 'ana', version_sesion: 'v-1'};
    const regularUser = {id: 'u-regular', usuario: 'juan', version_sesion: 'v-2'};
    const usersById = new Map([[adminUser.id, adminUser], [regularUser.id, regularUser]]);
    const admins = new Set(['ana']);
    const crudQueries = [];
    const client = {
        async query(sql) {
            crudQueries.push(sql);
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return {rowCount: null, rows: []};
            if (sql.includes('FOR UPDATE')) return {rowCount: 1, rows: [{code: 'I1'}]};
            if (sql.startsWith('DELETE')) return {rowCount: 1, rows: [{code: 'I1'}]};
            return {rows: [{count: 0, keys: []}], rowCount: 1};
        },
        release() {},
    };
    const pool = {
        async query(sql, values) {
            if (sql.includes('FROM "app_test"."usuarios" WHERE "id" = $1')) {
                const found = usersById.get(values[0]);
                return {rows: found ? [found] : []};
            }
            if (sql.includes('FROM "app_test"."administradores" WHERE "usuario" = $1')) {
                return {rows: admins.has(values[0]) ? [{'?column?': 1}] : []};
            }
            crudQueries.push(sql);
            if (sql.startsWith('WITH stats')) return entityResult([{code: 'I1', title: 'Primero'}]);
            return {rows: [], rowCount: 1};
        },
        async connect() { return client; },
    };
    const {base, auth} = await startCustomApp(t, system, pool, (app, _db, authInstance) => {
        app.get('/api/custom/open-to-users', requireUser(authInstance), (_req, res) => {
            res.json({ok: true});
        });
        app.get('/api/custom/admins-only', requireUser(authInstance), requireAdmin(authInstance), (_req, res) => {
            res.json({ok: true});
        });
    });

    const regularToken = (await auth.issueToken(regularUser)).token;
    const adminToken = (await auth.issueToken(adminUser)).token;
    const send = (path, method = 'GET', body, token) => fetch(`${base}${path}`, {
        method,
        headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });

    // Non-admin can still use /api/auth/me and custom routes guarded only by requireUser, but not requireAdmin.
    assert.equal((await send('/api/auth/me', 'GET', undefined, regularToken)).status, 200);
    assert.equal((await send('/api/custom/open-to-users', 'GET', undefined, regularToken)).status, 200);
    assert.equal((await send('/api/custom/admins-only', 'GET', undefined, regularToken)).status, 403);
    assert.equal((await send('/api/custom/admins-only', 'GET', undefined, adminToken)).status, 200);

    // Non-admin receives 403 no_autorizado across every CRUD route, delete-check, bulk-delete and /api/events.
    const blockedRequests = [
        ['/api/entities', 'GET', undefined],
        ['/api/entities/items', 'GET', undefined],
        ['/api/entities/items', 'POST', {code: 'I2', title: 'Segundo'}],
        ['/api/entities/items', 'PUT', {key: {code: 'I1'}, row: {code: 'I1', title: 'Cambio'}, version: '1'}],
        ['/api/entities/items', 'DELETE', {code: 'I1'}],
        ['/api/entities/items/delete-check', 'POST', {keys: [{code: 'I1'}]}],
        ['/api/entities/items/bulk-delete', 'POST', {keys: [{code: 'I1'}]}],
        ['/api/events', 'GET', undefined],
    ];
    for (const [path, method, body] of blockedRequests) {
        const res = await send(path, method, body, regularToken);
        assert.equal(res.status, 403, `${method} ${path}`);
        const payload = await res.json();
        assert.equal(payload.codigo, 'no_autorizado', `${method} ${path}`);
        assert.equal(typeof payload.error, 'string');
    }
    assert.equal(crudQueries.length, 0);

    // Admin receives 200 / 204 across CRUD, delete-check, bulk-delete and /api/events.
    assert.equal((await send('/api/entities', 'GET', undefined, adminToken)).status, 200);
    assert.equal((await send('/api/entities/items', 'GET', undefined, adminToken)).status, 200);
    assert.equal((await send('/api/entities/items', 'POST', {code: 'I2', title: 'Segundo'}, adminToken)).status, 204);
    assert.equal((await send('/api/entities/items', 'PUT', {key: {code: 'I1'}, row: {code: 'I1', title: 'Cambio'}, version: '1'}, adminToken)).status, 204);
    assert.equal((await send('/api/entities/items', 'DELETE', {code: 'I1'}, adminToken)).status, 204);
    assert.equal((await send('/api/entities/items/delete-check', 'POST', {keys: [{code: 'I1'}]}, adminToken)).status, 200);
    assert.equal((await send('/api/entities/items/bulk-delete', 'POST', {keys: [{code: 'I1'}]}, adminToken)).status, 204);

    const abort = new AbortController();
    const events = await fetch(`${base}/api/events`, {headers: {Authorization: `Bearer ${adminToken}`}, signal: abort.signal});
    assert.equal(events.status, 200);
    const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
        assert.match((await reader.read()).value, /data: null/);
    } finally {
        abort.abort();
        await reader.cancel().catch(() => {});
    }
});

test('administrators config supports custom userColumn and fails fast when misconfigured', async t => {
    const customColSystem = createSystemWithOptions({administrators: {entity: 'staff', userColumn: 'login'}});
    const adminUser = {id: 'u-1', usuario: 'boss', version_sesion: 'v-1'};
    const seen = [];
    const pool = {
        async query(sql, values) {
            seen.push({sql, values});
            if (sql.includes('FROM "app_test"."usuarios"')) return {rows: [adminUser]};
            if (sql.includes('FROM "app_test"."staff" WHERE "login" = $1')) return {rows: [{'?column?': 1}]};
            return {rows: []};
        },
        connect: async () => { throw new Error('Unexpected connect'); },
    };
    const {base, auth} = await startCustomApp(t, customColSystem, pool);
    const {token} = await auth.issueToken(adminUser);
    const response = await fetch(`${base}/api/entities`, {headers: {Authorization: `Bearer ${token}`}});
    assert.equal(response.status, 200);
    assert.ok(seen.some(q => q.sql.includes('FROM "app_test"."staff" WHERE "login" = $1') && q.values[0] === 'boss'));

    const missingEntity = {...customColSystem, administrators: {entity: 'inexistente'}};
    assert.throws(() => createAuthentication(missingEntity, pool, secret), /administradores.*no existe/i);

    const missingColumn = {...customColSystem, administrators: {entity: 'items', userColumn: 'usuario'}};
    assert.throws(() => createAuthentication(missingColumn, pool, secret), /administradores.*campo "usuario"/i);
});

test('public registration is rejected when disabled (default or false)', async t => {
    for (const system of [exampleSystem, createSystemWithOptions({publicRegistration: false})]) {
        const pool = {
            query: async () => { throw new Error('Disabled registration must not query the database'); },
            connect: async () => { throw new Error('Unexpected connect'); },
        };
        const {base} = await startCustomApp(t, system, pool);
        const res = await fetch(`${base}/api/auth/register`, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({usuario: 'jugador1', contrasena: 'valid-long-password'}),
        });
        assert.equal(res.status, 404);
    }
});

test('public registration creates a user that can log in, rejects invalid/duplicate input, and is rate-limited', async t => {
    const system = createSystemWithOptions({publicRegistration: true});
    const users = new Map();
    const pool = {
        async query(sql, values) {
            if (sql.startsWith('INSERT INTO "app_test"."usuarios"')) {
                const columns = sql.match(/\(([^)]+)\)/)[1].split(', ').map(c => c.replaceAll('"', ''));
                const row = Object.fromEntries(columns.map((c, i) => [c, values[i]]));
                if (users.has(row.usuario)) {
                    throw Object.assign(new Error('duplicate key value violates unique constraint'), {code: '23505'});
                }
                users.set(row.usuario, row);
                return {rowCount: 1, rows: []};
            }
            if (sql.includes('WHERE "usuario" = $1')) {
                const found = users.get(values[0]);
                return {rows: found ? [found] : []};
            }
            if (sql.includes('WHERE "id" = $1')) {
                const found = [...users.values()].find(u => u.id === values[0]);
                return {rows: found ? [found] : []};
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        },
        connect: async () => { throw new Error('Unexpected connect'); },
    };
    const {base} = await startCustomApp(t, system, pool);
    const post = (path, body, token) => fetch(`${base}${path}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
        body: JSON.stringify(body),
    });

    const password = 'player-valid-password-123';
    const created = await post('/api/auth/register', {usuario: 'Jugador_1', contrasena: password});
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('cache-control'), 'no-store');
    const createdBody = await created.json();
    assert.equal(createdBody.user.usuario, 'jugador_1');
    assert.equal(typeof createdBody.user.id, 'string');
    assert.equal(typeof createdBody.token, 'string');
    assert.equal(createdBody.expiresIn, 86400);
    assert.ok(!JSON.stringify(createdBody).includes('contrasena_hash'));

    const stored = users.get('jugador_1');
    assert.ok(stored);
    assert.equal(await verifyPassword(password, stored.contrasena_hash), true);
    assert.equal(stored.recuperacion_hashes, '[]');

    // Token returned by register works on /api/auth/me, and login also succeeds immediately.
    const me = await fetch(`${base}/api/auth/me`, {headers: {Authorization: `Bearer ${createdBody.token}`}});
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), createdBody.user);

    const login = await post('/api/auth/login', {usuario: 'jugador_1', contrasena: password});
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.usuario, 'jugador_1');

    // Duplicate username (case-insensitive) returns 409 usuario_existente.
    const duplicate = await post('/api/auth/register', {usuario: 'JUGADOR_1', contrasena: password});
    assert.equal(duplicate.status, 409);
    const dupBody = await duplicate.json();
    assert.equal(dupBody.codigo, 'usuario_existente');
    assert.equal(typeof dupBody.error, 'string');

    // Invalid payloads are rejected before inserting.
    for (const invalid of [
        {},
        {usuario: 'ab', contrasena: password},
        {usuario: 'bad user!', contrasena: password},
        {usuario: 'jugador2', contrasena: 'short'},
        {usuario: 'jugador2', contrasena: password, id: 'injected'},
    ]) {
        const res = await post('/api/auth/register', invalid);
        assert.equal(res.status, 400, JSON.stringify(invalid));
    }
    assert.equal(users.size, 1);

    // Rate limiting applies to repeated public registration attempts.
    let limitedStatus = 0;
    for (let i = 0; i < 25; i++) {
        const res = await post('/api/auth/register', {});
        if (res.status === 429) {
            limitedStatus = 429;
            break;
        }
    }
    assert.equal(limitedStatus, 429);
});

test('withDatabaseTimezone configures session timezone cleanly and rejects invalid values', () => {
    const base = {host: '127.0.0.1', port: 5433, database: 'app'};
    assert.deepEqual(withDatabaseTimezone(base, undefined), base);
    assert.equal(
        withDatabaseTimezone(base, 'America/Argentina/Buenos_Aires').options,
        '-c timezone=America/Argentina/Buenos_Aires',
    );
    assert.equal(
        withDatabaseTimezone({...base, options: '-c statement_timeout=5000'}, 'UTC').options,
        '-c statement_timeout=5000 -c timezone=UTC',
    );
    const withUri = withDatabaseTimezone(
        {...base, connectionString: 'postgres://user:pass@127.0.0.1:5433/app?options=-c%20search_path%3Dssot'},
        'America/Argentina/Buenos_Aires',
    );
    assert.equal(
        new URL(withUri.connectionString).searchParams.get('options'),
        '-c search_path=ssot -c timezone=America/Argentina/Buenos_Aires',
    );
    for (const invalid of ['', ' ', 'UTC -c log_statement=all', "UTC'; DROP TABLE x; --"]) {
        assert.throws(() => withDatabaseTimezone(base, invalid), /Zona horaria inválida/);
    }
});

test('fromSql decodes SQL representations on entity reads and delete-check keys while still validating SSOT rules', async t => {
    const isShortTime = value => typeof value === 'string' && /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(value);
    const shortTimeBehaviour = {
        check: isShortTime,
        deserialize: text => isShortTime(text) ? parsed(text) : notParsed('type.shortTime'),
        serialize: value => value,
    };
    const customTypes = {
        ...baseTypeDefs,
        shortTime: {tsType: boxType()},
    };
    const customConstraints = {
        ...baseInputConstraints,
        shortTime: {minLength: 5, maxLength: 5, placeholder: 'HH:MM'},
    };
    const types = defineTypes({
        types: customTypes,
        behaviours: {...baseTypeBehaviours, shortTime: shortTimeBehaviour},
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
            inputConstraints: customConstraints[fieldDef.inputType ?? fieldDef.type],
            transform: fieldDef.transform ?? null,
            onCreate: fieldDef.onCreate ?? null,
            onUpdate: fieldDef.onUpdate ?? null,
            onPasswordChange: fieldDef.onPasswordChange ?? null,
        }),
    });
    const usuario = defineRecord(types, {
        id: {type: 'text', nullable: false, writable: false, visible: false, onCreate: 'uuid'},
        usuario: {type: 'text', label: 'Usuario', nullable: false, transform: 'username'},
        contrasena_hash: {type: 'text', nullable: false, readable: false, inputName: 'contrasena', inputType: 'password', transform: 'password'},
        recuperacion_hashes: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'empty-array', onPasswordChange: 'empty-array'},
        version_sesion: {type: 'text', nullable: false, readable: false, writable: false, onCreate: 'uuid', onUpdate: 'uuid'},
    });
    const room = defineRecord(types, {
        code: {type: 'text', nullable: false},
        name: {type: 'text', nullable: false, isName: true},
    });
    const schedule = defineRecord(types, {
        room: {type: 'text', nullable: false},
        starts_at: {type: 'shortTime', nullable: false},
        ends_at: {type: 'shortTime', nullable: true},
    });
    const context = withRecords(types, {usuario, room, schedule});
    const usuarios = defineEntity(context, {name: 'usuarios', record: 'usuario', pk: ['id'], uks: {usuario_unico: ['usuario']}});
    const rooms = defineEntity(context, {name: 'rooms', record: 'room', pk: ['code']});
    const schedules = defineEntity(context, {
        name: 'schedules',
        record: 'schedule',
        pk: ['room', 'starts_at'],
        fks: {room: {entity: 'rooms', fields: {room: 'code'}}},
    });
    let decoderCalls = 0;
    const system = defineAppSystem({
        context,
        entities: defineEntities({usuarios, rooms, schedules}),
        entityLabels: {usuarios: 'Usuarios', rooms: 'Salas', schedules: 'Horarios'},
        authenticationEntity: 'usuarios',
        sqlMapping: {
            text: sqlTypes.text,
            integer: sqlTypes.integer,
            boolean: sqlTypes.boolean,
            posInteger: sqlTypes.integer,
            password: sqlTypes.text,
            shortTime: sqlTypes.time,
        },
        fromSql: {
            shortTime: value => {
                decoderCalls++;
                return typeof value === 'string' && /^(\d{2}:\d{2}):00$/.test(value) ? value.slice(0, 5) : value;
            },
        },
    });

    const user = {id: 'u-1', usuario: 'admin', version_sesion: 'v-1'};
    let returnedRows = [
        {room: 'r1', starts_at: '19:30:00', ends_at: '24:00:00'},
        {room: 'r1', starts_at: '09:00:00', ends_at: null},
    ];
    const pool = {
        async query(sql) {
            if (sql.includes('FROM "ssot"."usuarios"')) return {rows: [user]};
            if (sql.startsWith('WITH stats')) return entityResult(returnedRows);
            if (sql.startsWith('WITH matching')) {
                return {rows: [{count: 1, keys: [{room: 'r1', starts_at: '19:30:00'}]}]};
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        },
        connect: async () => { throw new Error('Unexpected connect'); },
    };
    const {base, auth} = await startCustomApp(t, system, pool);
    const {token} = await auth.issueToken(user);

    const list = await fetch(`${base}/api/entities/schedules`, {headers: {Authorization: `Bearer ${token}`}});
    assert.equal(list.status, 200);
    const body = await list.json();
    assert.deepEqual(body.rows, [
        {room: 'r1', starts_at: '19:30', ends_at: '24:00'},
        {room: 'r1', starts_at: '09:00', ends_at: null},
    ]);
    assert.equal(decoderCalls, 3);

    const check = await fetch(`${base}/api/entities/rooms/delete-check`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
        body: JSON.stringify({keys: [{code: 'r1'}]}),
    });
    assert.equal(check.status, 200);
    assert.deepEqual(await check.json(), {
        blockers: [{entity: 'schedules', relationship: 'room', count: 1, keys: [{room: 'r1', starts_at: '19:30'}]}],
    });

    // Corrupt SQL value still fails SSOT validation after decoding.
    returnedRows = [{room: 'r1', starts_at: '19:30:15', ends_at: null}];
    const corrupt = await fetch(`${base}/api/entities/schedules`, {headers: {Authorization: `Bearer ${token}`}});
    assert.equal(corrupt.status, 500);
});
