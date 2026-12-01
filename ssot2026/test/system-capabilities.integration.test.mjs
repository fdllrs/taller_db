import assert from 'node:assert/strict';
import test from 'node:test';
import {
    captureSystemSnapshot,
    completeCoreField,
    defineEntities,
    defineEntity,
    defineRecord,
    defineTypes,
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
    createDatabasePool,
    databaseConfig,
    databaseSettings,
    defineAppSystem,
    requireUser,
    startServer,
} from 'ssot2026';

const value = result => { if (!result.ok) throw new Error(JSON.stringify(result.problems)); return result.value; };

function buildSystem(overrides = {}) {
    const schema = overrides.schema ?? 'cap_ssot';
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
    const item = defineRecord(types, {
        code: {type: 'text', label: 'Código'},
        title: {type: 'text', label: 'Título', isName: true},
    });
    const context = withRecords(types, {usuario, administrador, item});
    const usuarios = defineEntity(context, {name: 'usuarios', record: 'usuario', pk: ['id'], uks: {usuario_unico: ['usuario']}});
    const administradores = defineEntity(context, {
        name: 'administradores',
        record: 'administrador',
        pk: ['usuario'],
        fks: {usuario: {entity: 'usuarios', fields: ['usuario']}},
    });
    const items = defineEntity(context, {name: 'items', record: 'item', pk: ['code']});
    const entities = defineEntities({usuarios, administradores, items});
    const sqlMapping = {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
    };
    const system = defineAppSystem({
        context,
        entities,
        entityLabels: {usuarios: 'Usuarios', administradores: 'Administradores', items: 'Ítems'},
        authenticationEntity: 'usuarios',
        administrators: {entity: 'administradores'},
        publicRegistration: true,
        timezone: 'America/Argentina/Buenos_Aires',
        sqlMapping,
        schema,
        ...overrides,
    });
    const snapshot = value(captureSystemSnapshot(context, {systemId: 'cap-test', entities, records: context.records}));
    return {system, snapshot, sqlMapping, schema};
}

test('PostgreSQL: admin-only CRUD, public registration, error codigo and session timezone work end-to-end', {timeout: 60000}, async t => {
    const {system, snapshot, sqlMapping, schema} = buildSystem();
    const scratch = createPostgresScratch({...databaseSettings.database, ...databaseSettings.initialUser}, [schema]);
    const handle = value(await scratch.create('capabilities'));
    let started;
    let overrideServer;
    let extraPool;
    let uriPool;
    t.after(async () => {
        await overrideServer?.close();
        await started?.close();
        await extraPool?.end();
        await uriPool?.end();
        value(await scratch.destroy(handle));
    });

    const desired = value(projectSsotSchema(value(decodeSqlSsot(snapshot, sqlMapping)), schema));
    for (const sql of value(generateCreate(desired)).statements) await handle.session.query(sql.text, sql.values);
    await handle.session.query(`GRANT USAGE ON SCHEMA ${quote(schema)} TO ${quote(databaseSettings.appUser.user)}`, []);
    await handle.session.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${quote(schema)} TO ${quote(databaseSettings.appUser.user)}`, []);

    const scratchConfig = {...databaseConfig, database: handle.id};
    if (scratchConfig.connectionString) {
        const url = new URL(scratchConfig.connectionString);
        url.pathname = '/' + handle.id;
        scratchConfig.connectionString = url.toString();
    }

    const adminPassword = 'initial-admin-long-password';
    started = await startServer(system, {
        databaseConfig: scratchConfig,
        port: 0,
        host: '127.0.0.1',
        jwtSecret: 'capabilities-integration-secret-32-bytes',
        adminCredentials: {username: 'rootadmin', password: adminPassword},
        extraRoutes: (app, db, auth) => {
            app.get('/api/custom/clock', requireUser(auth), async (_req, res) => {
                const {rows} = await db.query("SELECT current_setting('TIMEZONE') AS tz");
                res.json({tz: rows[0].tz});
            });
            app.get('/api/custom/coded-error', () => {
                throw new ApiFailure(409, 'Recurso ocupado.', {codigo: 'recurso_ocupado'});
            });
            app.get('/api/custom/plain-error', () => {
                throw new ApiFailure(409, 'Conflicto sin código.');
            });
        },
    });

    // 1. Session timezone is configured on the very first query of the pool (and via createDatabasePool).
    const firstQuery = await started.pool.query('SHOW TIME ZONE');
    assert.equal(firstQuery.rows[0].TimeZone, 'America/Argentina/Buenos_Aires');

    extraPool = createDatabasePool(system, scratchConfig);
    const poolTz = await extraPool.query("SELECT current_setting('TIMEZONE') AS tz");
    assert.equal(poolTz.rows[0].tz, 'America/Argentina/Buenos_Aires');

    const uri = `postgres://${encodeURIComponent(scratchConfig.user)}:${encodeURIComponent(scratchConfig.password)}@${scratchConfig.host}:${scratchConfig.port}/${encodeURIComponent(scratchConfig.database)}`;
    uriPool = createDatabasePool(system, {connectionString: uri});
    const uriTz = await uriPool.query("SELECT current_setting('TIMEZONE') AS tz");
    assert.equal(uriTz.rows[0].tz, 'America/Argentina/Buenos_Aires');

    // StartServerOptions.timezone overrides system.timezone cleanly.
    overrideServer = await startServer(system, {
        databaseConfig: scratchConfig,
        timezone: 'UTC',
        port: 0,
        host: '127.0.0.1',
        jwtSecret: 'capabilities-integration-secret-32-bytes',
        initializeUsers: false,
    });
    assert.equal((await overrideServer.pool.query("SELECT current_setting('TIMEZONE') AS tz")).rows[0].tz, 'UTC');

    const base = `http://127.0.0.1:${started.port}`;
    const send = (path, method = 'GET', body, token) => fetch(`${base}${path}`, {
        method,
        headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });

    // 2. Error codigo behavior over HTTP.
    const codedErr = await send('/api/custom/coded-error');
    assert.equal(codedErr.status, 409);
    assert.deepEqual(await codedErr.json(), {error: 'Recurso ocupado.', codigo: 'recurso_ocupado'});
    const plainErr = await send('/api/custom/plain-error');
    assert.equal(plainErr.status, 409);
    assert.deepEqual(await plainErr.json(), {error: 'Conflicto sin código.'});

    // 3. Public registration creates a user in PostgreSQL who can immediately log in, and rejects duplicates.
    const playerPassword = 'player-secret-long-password';
    const registered = await send('/api/auth/register', 'POST', {usuario: 'Jugador1', contrasena: playerPassword});
    assert.equal(registered.status, 201);
    const regBody = await registered.json();
    assert.equal(regBody.user.usuario, 'jugador1');

    const dup = await send('/api/auth/register', 'POST', {usuario: 'jugador1', contrasena: playerPassword});
    assert.equal(dup.status, 409);
    assert.equal((await dup.json()).codigo, 'usuario_existente');

    const playerLogin = await send('/api/auth/login', 'POST', {usuario: 'jugador1', contrasena: playerPassword});
    assert.equal(playerLogin.status, 200);
    const {token: playerToken} = await playerLogin.json();

    // Non-admin user can use custom routes (and sees configured DB timezone), but receives 403 on CRUD/delete-check/events.
    const clock = await send('/api/custom/clock', 'GET', undefined, playerToken);
    assert.equal(clock.status, 200);
    assert.deepEqual(await clock.json(), {tz: 'America/Argentina/Buenos_Aires'});

    for (const [path, method, body] of [
        ['/api/entities', 'GET', undefined],
        ['/api/entities/items', 'GET', undefined],
        ['/api/entities/items', 'POST', {code: 'X', title: 'No'}],
        ['/api/entities/items/delete-check', 'POST', {keys: [{code: 'X'}]}],
        ['/api/entities/items/bulk-delete', 'POST', {keys: [{code: 'X'}]}],
        ['/api/events', 'GET', undefined],
    ]) {
        const res = await send(path, method, body, playerToken);
        assert.equal(res.status, 403, `${method} ${path}`);
        assert.equal((await res.json()).codigo, 'no_autorizado');
    }

    // 4. Initial admin (created by initializeUsers) was added to administradores and gets 200/204 on CRUD, delete-check and /api/events.
    const adminLogin = await send('/api/auth/login', 'POST', {usuario: 'rootadmin', contrasena: adminPassword});
    assert.equal(adminLogin.status, 200);
    const {token: adminToken} = await adminLogin.json();

    assert.equal((await send('/api/entities', 'GET', undefined, adminToken)).status, 200);
    assert.equal((await send('/api/entities/items', 'POST', {code: 'A1', title: 'Uno'}, adminToken)).status, 204);
    assert.equal((await send('/api/entities/items', 'GET', undefined, adminToken)).status, 200);
    assert.equal((await send('/api/entities/items/delete-check', 'POST', {keys: [{code: 'A1'}]}, adminToken)).status, 200);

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

    // Granting and revoking admin status takes effect immediately on CRUD and closes active SSE streams.
    assert.equal((await send('/api/entities/administradores', 'POST', {usuario: 'jugador1'}, adminToken)).status, 204);
    assert.equal((await send('/api/entities/items', 'GET', undefined, playerToken)).status, 200);
    const playerAbort = new AbortController();
    const playerEvents = await fetch(`${base}/api/events`, {headers: {Authorization: `Bearer ${playerToken}`}, signal: playerAbort.signal});
    assert.equal(playerEvents.status, 200);
    const playerReader = playerEvents.body.pipeThrough(new TextDecoderStream()).getReader();
    try {
        assert.match((await playerReader.read()).value, /data: null/);
        assert.equal((await send('/api/entities/administradores', 'DELETE', {usuario: 'jugador1'}, adminToken)).status, 204);
        let ended = false;
        for (let i = 0; i < 4; i++) {
            const chunk = await playerReader.read();
            if (chunk.done) { ended = true; break; }
        }
        assert.equal(ended, true);
    } finally {
        playerAbort.abort();
        await playerReader.cancel().catch(() => {});
    }
    const revoked = await send('/api/entities/items', 'GET', undefined, playerToken);
    assert.equal(revoked.status, 403);
    assert.equal((await revoked.json()).codigo, 'no_autorizado');
    assert.equal((await send('/api/events', 'GET', undefined, playerToken)).status, 403);
});
