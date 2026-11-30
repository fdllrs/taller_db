import assert from 'node:assert/strict';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createValidatedPool, loadTabData} from 'ssot2026';
import {defineRecord} from 'system-definition';
import {
    parseProcedureParams,
    readArgentinaClock,
    withTransaction,
} from '../dist/procedures/index.js';
import {startPadelServer} from '../dist/server.js';
import {padelContext, padelSystem} from '../dist/system.js';
import {withPadelDatabase} from './helpers/database.mjs';

const TEST_SECRET = 'padel-procedures-test-jwt-secret-over-32-bytes';
const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

async function callProc(base, name, body, token) {
    const headers = {'Content-Type': 'application/json'};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const response = await fetch(`${base}/api/procedimientos/${name}`, {
        method: 'POST',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return {status: response.status, body: await response.json()};
}

async function registerPlayer(base, usuario = 'jugador_proc') {
    const res = await fetch(`${base}/api/auth/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({usuario, contrasena: 'padel_jugador_2026'}),
    });
    assert.equal(res.status, 201);
    return (await res.json()).token;
}

test('procedures enforce 401 sin_sesion, 400 parametros_invalidos with problems, and 404 for unknown procedure', async () => {
    await withPadelDatabase(async ({config}) => {
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_proc_1', password: 'padel_admin_password_2026'},
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;

            const noSession = await callProc(base, 'listar_localidades', {});
            assert.equal(noSession.status, 401);
            assert.equal(noSession.body.codigo, 'sin_sesion');

            const token = await registerPlayer(base);

            const unknown = await callProc(base, 'no_existe', {}, token);
            assert.equal(unknown.status, 404);

            const extraKey = await callProc(base, 'listar_localidades', {extra: 1}, token);
            assert.equal(extraKey.status, 400);
            assert.equal(extraKey.body.codigo, 'parametros_invalidos');
            assert.ok(Array.isArray(extraKey.body.problems) && extraKey.body.problems.length > 0);

            const nonObject = await callProc(base, 'listar_localidades', [1, 2], token);
            assert.equal(nonObject.status, 400);
            assert.equal(nonObject.body.codigo, 'parametros_invalidos');
            assert.ok(Array.isArray(nonObject.body.problems) && nonObject.body.problems.length > 0);
        } finally {
            await started.close();
        }
    });
});

test('listar_localidades returns only localidades with at least one Club without duplicates', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        await loadTabData(padelSystem, createValidatedPool(padelSystem, pool), dataDir);
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token = await registerPlayer(base, 'jugador_loc');

            const res = await callProc(base, 'listar_localidades', {}, token);
            assert.equal(res.status, 200);
            assert.deepEqual(res.body, [
                {
                    provincia: 'caba',
                    nombre_provincia: 'Ciudad Autónoma de Buenos Aires',
                    localidad: 'palermo',
                    nombre: 'Palermo',
                },
                {
                    provincia: 'pba',
                    nombre_provincia: 'Provincia de Buenos Aires',
                    localidad: 'vicente_lopez',
                    nombre: 'Vicente López',
                },
            ]);
        } finally {
            await started.close();
        }
    });
});

test('listar_clubes returns each Club with its Canchas and Horario rows, [] for empty locality, and 400 on invalid params', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        await loadTabData(padelSystem, createValidatedPool(padelSystem, pool), dataDir);
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token = await registerPlayer(base, 'jugador_clubes');

            const missing = await callProc(base, 'listar_clubes', {provincia: 'caba'}, token);
            assert.equal(missing.status, 400);
            assert.equal(missing.body.codigo, 'parametros_invalidos');
            assert.ok(Array.isArray(missing.body.problems) && missing.body.problems.length > 0);

            const badType = await callProc(base, 'listar_clubes', {provincia: 123, localidad: 'palermo'}, token);
            assert.equal(badType.status, 400);
            assert.equal(badType.body.codigo, 'parametros_invalidos');
            assert.ok(Array.isArray(badType.body.problems) && badType.body.problems.some(p => p.field === 'provincia'));

            const palermo = await callProc(base, 'listar_clubes', {provincia: 'caba', localidad: 'palermo'}, token);
            assert.equal(palermo.status, 200);
            assert.deepEqual(palermo.body, [
                {
                    club: 'hollywood',
                    nombre: 'Hollywood Pádel',
                    canchas: [
                        {cancha: 1, nombre: 'Cancha Central'},
                        {cancha: 2, nombre: 'Cancha Techo'},
                    ],
                    horario: [
                        {dia_semana: 1, apertura: '09:00', cierre: '23:00'},
                        {dia_semana: 2, apertura: '09:00', cierre: '23:00'},
                        {dia_semana: 3, apertura: '09:00', cierre: '23:00'},
                        {dia_semana: 4, apertura: '09:00', cierre: '23:00'},
                        {dia_semana: 5, apertura: '09:00', cierre: '23:00'},
                        {dia_semana: 6, apertura: '09:00', cierre: '22:00'},
                        {dia_semana: 7, apertura: '09:00', cierre: '22:00'},
                    ],
                },
                {
                    club: 'palermo',
                    nombre: 'Pádel Palermo',
                    canchas: [
                        {cancha: 1, nombre: 'Cancha 1'},
                        {cancha: 2, nombre: 'Cancha 2'},
                    ],
                    horario: [
                        {dia_semana: 1, apertura: '08:00', cierre: '24:00'},
                        {dia_semana: 2, apertura: '08:00', cierre: '24:00'},
                        {dia_semana: 3, apertura: '08:00', cierre: '24:00'},
                        {dia_semana: 4, apertura: '08:00', cierre: '24:00'},
                        {dia_semana: 5, apertura: '08:00', cierre: '24:00'},
                        {dia_semana: 6, apertura: '08:00', cierre: '24:00'},
                    ],
                },
            ]);

            const belgrano = await callProc(base, 'listar_clubes', {provincia: 'caba', localidad: 'belgrano'}, token);
            assert.equal(belgrano.status, 200);
            assert.deepEqual(belgrano.body, []);
        } finally {
            await started.close();
        }
    });
});

test('ver_club returns court blocks, marks started and reserved blocks occupied, handles closed days, 404, 409, and 400', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token = await registerPlayer(base, 'jugador_ver_club');

            // Read PG Argentina clock as single source of truth for relative dates.
            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date - 1) AS ayer,
                        (localtimestamp::date + 1) AS manana,
                        (localtimestamp::date + 14) AS limite,
                        (localtimestamp::date + 15) AS pasado_limite,
                        EXTRACT(ISODOW FROM localtimestamp::date)::int AS dow_hoy,
                        to_char(localtimestamp, 'HH24:MI') AS hora_actual,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(0, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 7
                            LIMIT 1
                        ) AS proximo_domingo,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                            LIMIT 1
                        ) AS proximo_habil`,
            );

            // 400 invalid fecha & extra key.
            const badFecha = await callProc(base, 'ver_club', {club: 'palermo', fecha: '2026-02-30'}, token);
            assert.equal(badFecha.status, 400);
            assert.equal(badFecha.body.codigo, 'parametros_invalidos');
            assert.ok(badFecha.body.problems.some(p => p.field === 'fecha'));

            const extraParam = await callProc(base, 'ver_club', {club: 'palermo', fecha: clock.hoy, otro: true}, token);
            assert.equal(extraParam.status, 400);
            assert.equal(extraParam.body.codigo, 'parametros_invalidos');

            // 404 club_inexistente.
            const missingClub = await callProc(base, 'ver_club', {club: 'inexistente', fecha: clock.hoy}, token);
            assert.equal(missingClub.status, 404);
            assert.equal(missingClub.body.codigo, 'club_inexistente');

            // 409 fuera_de_ventana for ayer and hoy + 15.
            const beforeWindow = await callProc(base, 'ver_club', {club: 'palermo', fecha: clock.ayer}, token);
            assert.equal(beforeWindow.status, 409);
            assert.equal(beforeWindow.body.codigo, 'fuera_de_ventana');

            const afterWindow = await callProc(base, 'ver_club', {club: 'palermo', fecha: clock.pasado_limite}, token);
            assert.equal(afterWindow.status, 409);
            assert.equal(afterWindow.body.codigo, 'fuera_de_ventana');

            // Boundary hoy + 14 is accepted.
            const boundary = await callProc(base, 'ver_club', {club: 'hollywood', fecha: clock.limite}, token);
            assert.equal(boundary.status, 200);
            assert.equal(boundary.body.club, 'hollywood');

            // Closed day (Palermo on Sunday) returns horario: null and empty bloques per cancha.
            const closedDay = await callProc(base, 'ver_club', {club: 'palermo', fecha: clock.proximo_domingo}, token);
            assert.equal(closedDay.status, 200);
            assert.deepEqual(closedDay.body, {
                club: 'palermo',
                nombre: 'Pádel Palermo',
                horario: null,
                canchas: [
                    {cancha: 1, nombre: 'Cancha 1', bloques: []},
                    {cancha: 2, nombre: 'Cancha 2', bloques: []},
                ],
            });

            // Open day with cierre = 24:00 + reservation on Cancha 1 at 19:00-20:00 (bloques 19:00 and 19:30).
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '19:00', 'jugador_ver_club', NULL)`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '19:00', '19:00'), ('palermo', 1, $1, '19:30', '19:00')`,
                [clock.proximo_habil],
            );

            const openDay = await callProc(base, 'ver_club', {club: 'palermo', fecha: clock.proximo_habil}, token);
            assert.equal(openDay.status, 200);
            assert.deepEqual(openDay.body.horario, {apertura: '08:00', cierre: '24:00'});
            assert.equal(openDay.body.canchas.length, 2);

            const cancha1 = openDay.body.canchas[0];
            assert.equal(cancha1.bloques.length, 32); // 08:00 .. 23:30
            assert.equal(cancha1.bloques[0].hora, '08:00');
            assert.equal(cancha1.bloques.at(-1).hora, '23:30');
            assert.equal(cancha1.bloques.find(b => b.hora === '19:00')?.libre, false);
            assert.equal(cancha1.bloques.find(b => b.hora === '19:30')?.libre, false);
            assert.equal(cancha1.bloques.find(b => b.hora === '20:00')?.libre, true);

            const cancha2 = openDay.body.canchas[1];
            assert.equal(cancha2.bloques.find(b => b.hora === '19:00')?.libre, true);
            assert.equal(cancha2.bloques.find(b => b.hora === '19:30')?.libre, true);

            // Half-hour opening/closing (Olivos on weekday: 08:30 to 23:30 = 30 blocks).
            const olivosDay = await callProc(base, 'ver_club', {club: 'olivos', fecha: clock.proximo_habil}, token);
            assert.equal(olivosDay.status, 200);
            assert.deepEqual(olivosDay.body.horario, {apertura: '08:30', cierre: '23:30'});
            assert.equal(olivosDay.body.canchas[0].bloques[0].hora, '08:30');
            assert.equal(olivosDay.body.canchas[0].bloques.at(-1).hora, '23:00');
            assert.equal(olivosDay.body.canchas[0].bloques.length, 30);

            // Today: started blocks (hora <= localtimestamp) MUST return libre: false.
            await validatedPool.query(
                `INSERT INTO ssot.clubes (club, nombre, provincia, localidad)
                 VALUES ('siempre_abierto', 'Siempre Abierto', 'caba', 'palermo')`,
            );
            await validatedPool.query(
                `INSERT INTO ssot.canchas (club, cancha, nombre)
                 VALUES ('siempre_abierto', 1, 'Cancha Única')`,
            );
            await validatedPool.query(
                `INSERT INTO ssot.horarios (club, dia_semana, apertura, cierre)
                 VALUES ('siempre_abierto', $1, '00:00', '24:00')`,
                [clock.dow_hoy],
            );

            const todayView = await callProc(base, 'ver_club', {club: 'siempre_abierto', fecha: clock.hoy}, token);
            assert.equal(todayView.status, 200);
            const blocksToday = todayView.body.canchas[0].bloques;
            assert.equal(blocksToday.length, 48); // 00:00 .. 23:30
            // 00:00 has always started on today's date (00:00 <= localtimestamp).
            assert.equal(blocksToday[0].hora, '00:00');
            assert.equal(blocksToday[0].libre, false);
            for (const block of blocksToday) {
                if (block.hora <= clock.hora_actual) {
                    assert.equal(block.libre, false, `Expected started block ${block.hora} <= ${clock.hora_actual} to be occupied`);
                }
            }
            // Any block strictly after the current PG minute at response time is free.
            const {rows: [afterClock]} = await validatedPool.query(
                `SELECT to_char(localtimestamp, 'HH24:MI') AS hora_actual`,
            );
            for (const block of blocksToday) {
                if (block.hora > afterClock.hora_actual) {
                    assert.equal(block.libre, true, `Expected future block ${block.hora} > ${afterClock.hora_actual} to be free`);
                }
            }
        } finally {
            await started.close();
        }
    });
});

test('procedure framework helpers support optional params, transactions (commit/rollback), and /jugadores/ventana', async () => {
    const optionalSchema = defineRecord(padelContext, {
        club: {type: 'text', nullable: false},
        nota: {type: 'text', nullable: true},
    });
    assert.deepEqual(parseProcedureParams(optionalSchema, {club: 'palermo'}), {club: 'palermo'});
    assert.deepEqual(parseProcedureParams(optionalSchema, {club: 'palermo', nota: 'hola'}), {
        club: 'palermo',
        nota: 'hola',
    });
    assert.throws(
        () => parseProcedureParams(optionalSchema, {club: 'palermo', extra: 1}),
        err => err.codigo === 'parametros_invalidos',
    );

    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token = await registerPlayer(base, 'jugador_fw');

            const clock = await readArgentinaClock(validatedPool);
            const ventanaRes = await fetch(`${base}/jugadores/ventana`, {
                headers: {Authorization: `Bearer ${token}`},
            });
            assert.equal(ventanaRes.status, 200);
            assert.deepEqual(await ventanaRes.json(), {desde: clock.desde, hasta: clock.hasta});

            // withTransaction commits on success.
            const committed = await withTransaction(validatedPool, async client => {
                await client.query(
                    `INSERT INTO ssot.provincias (provincia, nombre) VALUES ('tx_ok', 'TX OK')`,
                );
                return 'ok';
            });
            assert.equal(committed, 'ok');
            const okRows = await validatedPool.query(`SELECT nombre FROM ssot.provincias WHERE provincia = 'tx_ok'`);
            assert.equal(okRows.rows.length, 1);

            // withTransaction rolls back on error.
            await assert.rejects(
                () => withTransaction(validatedPool, async client => {
                    await client.query(
                        `INSERT INTO ssot.provincias (provincia, nombre) VALUES ('tx_fail', 'TX FAIL')`,
                    );
                    throw new Error('boom');
                }),
                /boom/,
            );
            const failRows = await validatedPool.query(`SELECT nombre FROM ssot.provincias WHERE provincia = 'tx_fail'`);
            assert.equal(failRows.rows.length, 0);
        } finally {
            await started.close();
        }
    });
});
