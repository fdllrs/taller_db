import assert from 'node:assert/strict';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createValidatedPool, loadTabData} from 'ssot2026';
import {defineRecord} from 'system-definition';
import {
    cambiarHorarioReservaProcedure,
    parseProcedureParams,
    readArgentinaClock,
    reservarProcedure,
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
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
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
                            FROM generate_series(1, 14) AS offset_dias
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
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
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

test('reservar validates cancha_inexistente, creates reserva and consecutive bloques_reservados with optional a_nombre_de', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token = await registerPlayer(base, 'jugador_res_ok');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT (
                    SELECT (localtimestamp::date + offset_dias)
                    FROM generate_series(1, 14) AS offset_dias
                    WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                    LIMIT 1
                ) AS proximo_habil`,
            );

            // 404 cancha_inexistente
            const noCancha = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 99,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 2,
            }, token);
            assert.equal(noCancha.status, 404);
            assert.equal(noCancha.body.codigo, 'cancha_inexistente');

            // 200 happy path without a_nombre_de (and 3 blocks)
            const ok = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 3,
            }, token);
            assert.equal(ok.status, 200);
            assert.deepEqual(ok.body, {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            });

            const {rows: resRows} = await validatedPool.query(
                `SELECT titular, a_nombre_de FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00'`,
                [clock.proximo_habil],
            );
            assert.deepEqual(resRows, [{titular: 'jugador_res_ok', a_nombre_de: null}]);

            const {rows: blockRows} = await validatedPool.query(
                `SELECT hora FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00' ORDER BY hora`,
                [clock.proximo_habil],
            );
            assert.deepEqual(blockRows.map(r => r.hora), ['19:00', '19:30', '20:00']);

            // 200 with a_nombre_de (up to midnight cierre 24:00)
            const okNamed = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.proximo_habil,
                hora_inicio: '23:00',
                bloques: 2,
                a_nombre_de: 'Teléfono Martín',
            }, token);
            assert.equal(okNamed.status, 200);
            const {rows: namedRows} = await validatedPool.query(
                `SELECT titular, a_nombre_de FROM ssot.reservas WHERE club = 'palermo' AND cancha = 2 AND fecha = $1 AND hora_inicio = '23:00'`,
                [clock.proximo_habil],
            );
            assert.deepEqual(namedRows, [{titular: 'jugador_res_ok', a_nombre_de: 'Teléfono Martín'}]);
        } finally {
            await started.close();
        }
    });
});

test('reservar enforces duracion_minima, fuera_de_ventana, ya_empezo, fuera_de_horario, horario_ocupado, and concurrency', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const token1 = await registerPlayer(base, 'jugador_res_1');
            const token2 = await registerPlayer(base, 'jugador_res_2');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date - 1) AS ayer,
                        (localtimestamp::date + 15) AS pasado_limite,
                        EXTRACT(ISODOW FROM localtimestamp::date)::int AS dow_hoy,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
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

            // 400 parametros_invalidos on non-:00/:30 start time.
            const badHora = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:15',
                bloques: 2,
            }, token1);
            assert.equal(badHora.status, 400);
            assert.equal(badHora.body.codigo, 'parametros_invalidos');

            // 409 duracion_minima
            const minDur = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 1,
            }, token1);
            assert.equal(minDur.status, 409);
            assert.equal(minDur.body.codigo, 'duracion_minima');

            // 409 fuera_de_ventana (ayer & hoy + 15)
            const beforeWin = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.ayer,
                hora_inicio: '19:00',
                bloques: 2,
            }, token1);
            assert.equal(beforeWin.status, 409);
            assert.equal(beforeWin.body.codigo, 'fuera_de_ventana');

            const afterWin = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.pasado_limite,
                hora_inicio: '19:00',
                bloques: 2,
            }, token1);
            assert.equal(afterWin.status, 409);
            assert.equal(afterWin.body.codigo, 'fuera_de_ventana');

            // 409 ya_empezo (today at 00:00 has always started on today's date)
            await validatedPool.query(
                `INSERT INTO ssot.clubes (club, nombre, provincia, localidad)
                 VALUES ('abierto_hoy', 'Abierto Hoy', 'caba', 'palermo')`,
            );
            await validatedPool.query(
                `INSERT INTO ssot.canchas (club, cancha, nombre)
                 VALUES ('abierto_hoy', 1, 'Cancha 1')`,
            );
            await validatedPool.query(
                `INSERT INTO ssot.horarios (club, dia_semana, apertura, cierre)
                 VALUES ('abierto_hoy', $1, '00:00', '24:00')`,
                [clock.dow_hoy],
            );
            const startedToday = await callProc(base, 'reservar', {
                club: 'abierto_hoy',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
                bloques: 2,
            }, token1);
            assert.equal(startedToday.status, 409);
            assert.equal(startedToday.body.codigo, 'ya_empezo');

            // 409 fuera_de_horario: closed day (Palermo Sunday)
            const closedDay = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_domingo,
                hora_inicio: '19:00',
                bloques: 2,
            }, token1);
            assert.equal(closedDay.status, 409);
            assert.equal(closedDay.body.codigo, 'fuera_de_horario');

            // 409 fuera_de_horario: before apertura (Palermo opens 08:00)
            const beforeOpen = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '07:30',
                bloques: 2,
            }, token1);
            assert.equal(beforeOpen.status, 409);
            assert.equal(beforeOpen.body.codigo, 'fuera_de_horario');

            // 409 fuera_de_horario: midnight overflow (23:30 + 2 blocks > 24:00)
            const midnightOverflow = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '23:30',
                bloques: 2,
            }, token1);
            assert.equal(midnightOverflow.status, 409);
            assert.equal(midnightOverflow.body.codigo, 'fuera_de_horario');

            // Concurrent reservations on the exact same Bloque: 1 wins, 1 gets horario_ocupado!
            const [resA, resB] = await Promise.all([
                callProc(base, 'reservar', {
                    club: 'palermo',
                    cancha: 1,
                    fecha: clock.proximo_habil,
                    hora_inicio: '19:00',
                    bloques: 2,
                }, token1),
                callProc(base, 'reservar', {
                    club: 'palermo',
                    cancha: 1,
                    fecha: clock.proximo_habil,
                    hora_inicio: '19:00',
                    bloques: 2,
                }, token2),
            ]);
            const statuses = [resA.status, resB.status].sort((a, b) => a - b);
            assert.deepEqual(statuses, [200, 409]);
            const loser = resA.status === 409 ? resA : resB;
            assert.equal(loser.body.codigo, 'horario_ocupado');

            // Overlapping reservation starting at 18:30 (2 blocks -> 18:30 & 19:00) hits bloques_reservados PK -> 409 horario_ocupado, leaving zero partial rows!
            const overlap = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:30',
                bloques: 2,
            }, token2);
            assert.equal(overlap.status, 409);
            assert.equal(overlap.body.codigo, 'horario_ocupado');

            const {rows: partialReservas} = await validatedPool.query(
                `SELECT 1 FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '18:30'`,
                [clock.proximo_habil],
            );
            assert.equal(partialReservas.length, 0);

            // Non-23505 DB errors are rethrown cleanly (not swallowed as horario_ocupado).
            const failingPool = {
                async connect() {
                    return {
                        async query(sql) {
                            if (sql.includes('FROM ssot.canchas')) {
                                return {rows: [{fuera_de_ventana: false, es_hoy: false, hora_actual: '10:00', dia_semana: 1}]};
                            }
                            if (sql.includes('FROM ssot.horarios')) {
                                return {rows: [{apertura: '08:00', cierre: '24:00'}]};
                            }
                            if (sql.includes('INSERT INTO ssot.reservas')) {
                                throw new Error('simulated db error');
                            }
                            return {rows: []};
                        },
                        release() {},
                    };
                },
            };
            await assert.rejects(
                () => reservarProcedure.handler({
                    db: failingPool,
                    pool: failingPool,
                    user: {id: 'u1', usuario: 'jugador_res_1', versionSesion: 'v1'},
                    params: {
                        club: 'palermo',
                        cancha: 1,
                        fecha: clock.proximo_habil,
                        hora_inicio: '20:00',
                        bloques: 2,
                    },
                }),
                /simulated db error/,
            );
        } finally {
            await started.close();
        }
    });
});

test('cancelar_reserva authorizes titular or Club Encargado, enforces 404/403/409, and deletes Bloques, Partida, and Jugadores atomically', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenTitular = await registerPlayer(base, 'jugador_cancela');
            const tokenOtro = await registerPlayer(base, 'jugador_ajeno');
            const tokenEncPalermo = await registerPlayer(base, 'enc_cancel_palermo');
            const tokenEncHollywood = await registerPlayer(base, 'enc_cancel_hollywood');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_cancel_palermo'), ('hollywood', 'enc_cancel_hollywood')`,
            );

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                            LIMIT 1
                        ) AS proximo_habil`,
            );

            // 404 reserva_inexistente
            const missing = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenTitular);
            assert.equal(missing.status, 404);
            assert.equal(missing.body.codigo, 'reserva_inexistente');

            // Create reservation via reservar + seed Partida and 2 Jugadores via SQL.
            const created = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 3,
            }, tokenTitular);
            assert.equal(created.status, 200);

            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '19:00')`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '19:00', 'jugador_cancela', 1),
                        ('palermo', 1, $1, '19:00', 'jugador_ajeno', 2)`,
                [clock.proximo_habil],
            );

            // 403 no_autorizado for unrelated jugador and for Encargado of a different club.
            const unauthOther = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenOtro);
            assert.equal(unauthOther.status, 403);
            assert.equal(unauthOther.body.codigo, 'no_autorizado');

            const unauthOtherClubEnc = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenEncHollywood);
            assert.equal(unauthOtherClubEnc.status, 403);
            assert.equal(unauthOtherClubEnc.body.codigo, 'no_autorizado');

            // 200 titular cancels -> deletes partida_jugadores, partidas, bloques_reservados, reservas.
            const cancelTitular = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenTitular);
            assert.equal(cancelTitular.status, 200);
            assert.deepEqual(cancelTitular.body, {});

            const {rows: [counts]} = await validatedPool.query(
                `SELECT (SELECT COUNT(*)::int FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS reservas,
                        (SELECT COUNT(*)::int FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS bloques,
                        (SELECT COUNT(*)::int FROM ssot.partidas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS partidas,
                        (SELECT COUNT(*)::int FROM ssot.partida_jugadores WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS jugadores`,
                [clock.proximo_habil],
            );
            assert.deepEqual(counts, {reservas: 0, bloques: 0, partidas: 0, jugadores: 0});

            // Encargado of the Club can cancel another user's reservation.
            const resOtro = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.proximo_habil,
                hora_inicio: '20:00',
                bloques: 2,
            }, tokenOtro);
            assert.equal(resOtro.status, 200);

            const cancelEnc = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.proximo_habil,
                hora_inicio: '20:00',
            }, tokenEncPalermo);
            assert.equal(cancelEnc.status, 200);
            assert.deepEqual(cancelEnc.body, {});

            // 409 ya_empezo for started reservation (seeded today at 00:00).
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_cancela', NULL)`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00', '00:00'), ('palermo', 1, $1, '00:30', '00:00')`,
                [clock.hoy],
            );

            const cancelStarted = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
            }, tokenTitular);
            assert.equal(cancelStarted.status, 409);
            assert.equal(cancelStarted.body.codigo, 'ya_empezo');
        } finally {
            await started.close();
        }
    });
});

test('mis_reservas returns propias and unidas from today onward with jugadores ordered by orden', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenAna = await registerPlayer(base, 'jugador_mis_1');
            await registerPlayer(base, 'jugador_mis_2');
            await registerPlayer(base, 'jugador_mis_3');
            await registerPlayer(base, 'jugador_mis_4');

            // Empty initially.
            const empty = await callProc(base, 'mis_reservas', {}, tokenAna);
            assert.equal(empty.status, 200);
            assert.deepEqual(empty.body, {propias: [], unidas: []});

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date - 1) AS ayer,
                        (localtimestamp::date + 1) AS manana,
                        (localtimestamp::date + 2) AS pasado`,
            );

            // Seed past reservation & past joined partida (yesterday) -> MUST be excluded.
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('hollywood', 1, $1, '18:00', 'jugador_mis_1', NULL),
                        ('hollywood', 2, $1, '19:00', 'jugador_mis_2', NULL)`,
                [clock.ayer],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('hollywood', 1, $1, '18:00', '18:00'), ('hollywood', 1, $1, '18:30', '18:00'),
                        ('hollywood', 2, $1, '19:00', '19:00'), ('hollywood', 2, $1, '19:30', '19:00')`,
                [clock.ayer],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('hollywood', 2, $1, '19:00')`,
                [clock.ayer],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('hollywood', 2, $1, '19:00', 'jugador_mis_2', 1),
                        ('hollywood', 2, $1, '19:00', 'jugador_mis_1', 2)`,
                [clock.ayer],
            );

            // Today reservation (propia, no partida) seeded via SQL so even 00:00 today is returned.
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_mis_1', NULL)`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00', '00:00'), ('palermo', 1, $1, '00:30', '00:00')`,
                [clock.hoy],
            );

            // Future own reservation with SQL-seeded Partida and gapped orden (1, 3, 4).
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('hollywood', 1, $1, '20:00', 'jugador_mis_1', NULL)`,
                [clock.manana],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('hollywood', 1, $1, '20:00', '20:00'),
                        ('hollywood', 1, $1, '20:30', '20:00'),
                        ('hollywood', 1, $1, '21:00', '20:00')`,
                [clock.manana],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('hollywood', 1, $1, '20:00')`,
                [clock.manana],
            );
            // Insert out of orden order to verify SQL ORDER BY orden.
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('hollywood', 1, $1, '20:00', 'jugador_mis_4', 4),
                        ('hollywood', 1, $1, '20:00', 'jugador_mis_1', 1),
                        ('hollywood', 1, $1, '20:00', 'jugador_mis_3', 3)`,
                [clock.manana],
            );

            // Future joined partida (owned by jugador_mis_2, joined by jugador_mis_1 at orden 3).
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('olivos', 1, $1, '19:00', 'jugador_mis_2', NULL)`,
                [clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('olivos', 1, $1, '19:00', '19:00'), ('olivos', 1, $1, '19:30', '19:00')`,
                [clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('olivos', 1, $1, '19:00')`,
                [clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('olivos', 1, $1, '19:00', 'jugador_mis_1', 3),
                        ('olivos', 1, $1, '19:00', 'jugador_mis_2', 1),
                        ('olivos', 1, $1, '19:00', 'jugador_mis_3', 2)`,
                [clock.pasado],
            );

            const res = await callProc(base, 'mis_reservas', {}, tokenAna);
            assert.equal(res.status, 200);
            assert.deepEqual(res.body, {
                propias: [
                    {
                        club: 'palermo',
                        cancha: 1,
                        fecha: clock.hoy,
                        hora_inicio: '00:00',
                        bloques: 2,
                        nombre_club: 'Pádel Palermo',
                        nombre_cancha: 'Cancha 1',
                        partida: null,
                    },
                    {
                        club: 'hollywood',
                        cancha: 1,
                        fecha: clock.manana,
                        hora_inicio: '20:00',
                        bloques: 3,
                        nombre_club: 'Hollywood Pádel',
                        nombre_cancha: 'Cancha Central',
                        partida: {
                            jugadores: ['jugador_mis_1', 'jugador_mis_3', 'jugador_mis_4'],
                        },
                    },
                ],
                unidas: [
                    {
                        club: 'olivos',
                        cancha: 1,
                        fecha: clock.pasado,
                        hora_inicio: '19:00',
                        bloques: 2,
                        nombre_club: 'Olivos Pádel Club',
                        nombre_cancha: 'Cancha 1',
                        creador: 'jugador_mis_2',
                        jugadores: ['jugador_mis_2', 'jugador_mis_3', 'jugador_mis_1'],
                    },
                ],
            });
        } finally {
            await started.close();
        }
    });
});

test('buscar_horarios validates params/errors, respects hora_desde <= inicio < hora_hasta, duration, Horario, occupied and started blocks', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );

        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;

            const noSession = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: '2026-12-01',
            });
            assert.equal(noSession.status, 401);
            assert.equal(noSession.body.codigo, 'sin_sesion');

            const token = await registerPlayer(base, 'jugador_buscar');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date - 1) AS ayer,
                        (localtimestamp::date + 14) AS limite,
                        (localtimestamp::date + 15) AS pasado_limite,
                        EXTRACT(ISODOW FROM localtimestamp::date)::int AS dow_hoy,
                        to_char(localtimestamp, 'HH24:MI') AS hora_actual,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 7
                            LIMIT 1
                        ) AS proximo_domingo,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 5
                            LIMIT 1
                        ) AS proximo_habil`,
            );

            // 400 parametros_invalidos
            const badHora = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                hora_desde: '09:15',
            }, token);
            assert.equal(badHora.status, 400);
            assert.equal(badHora.body.codigo, 'parametros_invalidos');

            const badBloques = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                bloques: 0,
            }, token);
            assert.equal(badBloques.status, 400);
            assert.equal(badBloques.body.codigo, 'parametros_invalidos');

            // 409 duracion_minima
            const shortDur = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                bloques: 1,
            }, token);
            assert.equal(shortDur.status, 409);
            assert.equal(shortDur.body.codigo, 'duracion_minima');

            // 409 fuera_de_ventana
            const beforeWin = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.ayer,
            }, token);
            assert.equal(beforeWin.status, 409);
            assert.equal(beforeWin.body.codigo, 'fuera_de_ventana');

            const afterWin = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.pasado_limite,
            }, token);
            assert.equal(afterWin.status, 409);
            assert.equal(afterWin.body.codigo, 'fuera_de_ventana');

            // Empty locality returns [].
            const emptyLoc = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'belgrano',
                fecha: clock.proximo_habil,
            }, token);
            assert.equal(emptyLoc.status, 200);
            assert.deepEqual(emptyLoc.body, []);

            // Reserve palermo cancha 1 at 19:00-20:00 (2 blocks) and hollywood cancha 1 at 19:00-20:00.
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '19:00', 'jugador_buscar', NULL),
                        ('hollywood', 1, $1, '19:00', 'jugador_buscar', NULL)`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '19:00', '19:00'), ('palermo', 1, $1, '19:30', '19:00'),
                        ('hollywood', 1, $1, '19:00', '19:00'), ('hollywood', 1, $1, '19:30', '19:00')`,
                [clock.proximo_habil],
            );

            // Default bloques (2), no hora filter: ordered by hora, respects club Horario & occupied blocks.
            const allDay = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
            }, token);
            assert.equal(allDay.status, 200);
            const hours = allDay.body.map(entry => entry.hora);
            assert.deepEqual(hours, [...hours].sort());
            assert.equal(hours[0], '08:00');
            assert.equal(hours.at(-1), '23:00');
            assert.equal(hours.includes('23:30'), false); // 23:30 + 1h > 24:00

            // At 08:00 only palermo (opens 08:00) is free; hollywood opens 09:00.
            assert.deepEqual(allDay.body.find(e => e.hora === '08:00')?.opciones, [
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 1, nombre_cancha: 'Cancha 1'},
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 2, nombre_cancha: 'Cancha 2'},
            ]);

            // At 18:30 and 19:00 only Cancha 2 of each club is free (Cancha 1 occupied 19:00-20:00).
            assert.deepEqual(allDay.body.find(e => e.hora === '18:30')?.opciones, [
                {club: 'hollywood', nombre_club: 'Hollywood Pádel', cancha: 2, nombre_cancha: 'Cancha Techo'},
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 2, nombre_cancha: 'Cancha 2'},
            ]);
            assert.deepEqual(allDay.body.find(e => e.hora === '19:00')?.opciones, [
                {club: 'hollywood', nombre_club: 'Hollywood Pádel', cancha: 2, nombre_cancha: 'Cancha Techo'},
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 2, nombre_cancha: 'Cancha 2'},
            ]);

            // At 22:30 hollywood closes 23:00 so only palermo fits 1h (22:30-23:30).
            assert.deepEqual(allDay.body.find(e => e.hora === '22:30')?.opciones, [
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 1, nombre_cancha: 'Cancha 1'},
                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 2, nombre_cancha: 'Cancha 2'},
            ]);

            // Filter by hora_desde <= inicio < hora_hasta with hora_hasta = 24:00 and bloques = 3 (1h30).
            const night1h30 = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                hora_desde: '18:00',
                hora_hasta: '24:00',
                bloques: 3,
            }, token);
            assert.equal(night1h30.status, 200);
            assert.ok(night1h30.body.every(e => e.hora >= '18:00' && e.hora < '24:00'));
            assert.equal(night1h30.body.find(e => e.hora === '18:00')?.opciones.length, 2); // only Cancha 2 of each club fits 18:00-19:30
            assert.equal(night1h30.body.some(e => e.hora === '23:00'), false); // 23:00 + 1h30 = 24:30 > 24:00
            assert.equal(night1h30.body.at(-1)?.hora, '22:30'); // 22:30 + 1h30 = 24:00 fits at palermo

            // Morning window [08:00, 12:00): 11:30 is included, 12:00 is strictly excluded (< hora_hasta).
            const morning = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                hora_desde: '08:00',
                hora_hasta: '12:00',
                bloques: 4,
            }, token);
            assert.equal(morning.status, 200);
            assert.equal(morning.body[0]?.hora, '08:00');
            assert.equal(morning.body.at(-1)?.hora, '11:30');
            assert.equal(morning.body.some(e => e.hora === '12:00'), false);

            // Sunday: palermo closed, only hollywood (09:00-22:00) available; boundary hoy + 14 allowed.
            const sunday = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_domingo,
                bloques: 2,
            }, token);
            assert.equal(sunday.status, 200);
            assert.equal(sunday.body[0]?.hora, '09:00');
            assert.equal(sunday.body.at(-1)?.hora, '21:00');
            assert.ok(sunday.body.every(e => e.opciones.every(o => o.club === 'hollywood')));

            const onLimite = await callProc(base, 'buscar_horarios', {
                provincia: 'pba',
                localidad: 'vicente_lopez',
                fecha: clock.limite,
            }, token);
            assert.equal(onLimite.status, 200);
            assert.ok(onLimite.body.length > 0);

            // Today: already-started blocks (hora <= localtimestamp) MUST be excluded.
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
            const todayRes = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.hoy,
            }, token);
            assert.equal(todayRes.status, 200);
            assert.equal(todayRes.body.some(e => e.hora === '00:00'), false);
            for (const entry of todayRes.body) {
                assert.ok(entry.hora > clock.hora_actual, `Expected ${entry.hora} > ${clock.hora_actual}`);
            }

            // Inverted range [18:00, 12:00) yields [].
            const emptyRange = await callProc(base, 'buscar_horarios', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.proximo_habil,
                hora_desde: '18:00',
                hora_hasta: '12:00',
            }, token);
            assert.equal(emptyRange.status, 200);
            assert.deepEqual(emptyRange.body, []);
        } finally {
            await started.close();
        }
    });
});

test('ventana_de_reserva returns {desde, hasta} from hoy to hoy + 14 in Argentina timezone and rejects invalid params', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_win', password: 'padel_admin_password_2026'},
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;

            const noSession = await callProc(base, 'ventana_de_reserva', {});
            assert.equal(noSession.status, 401);
            assert.equal(noSession.body.codigo, 'sin_sesion');

            const token = await registerPlayer(base, 'jugador_win');

            const extra = await callProc(base, 'ventana_de_reserva', {dias: 14}, token);
            assert.equal(extra.status, 400);
            assert.equal(extra.body.codigo, 'parametros_invalidos');

            const clock = await readArgentinaClock(validatedPool);
            const res = await callProc(base, 'ventana_de_reserva', {}, token);
            assert.equal(res.status, 200);
            assert.deepEqual(res.body, {desde: clock.desde, hasta: clock.hasta});

            // Verify hasta is exactly 14 days after desde.
            const {rows: [span]} = await validatedPool.query(
                `SELECT ($2::date - $1::date) AS dias`,
                [res.body.desde, res.body.hasta],
            );
            assert.equal(span.dias, 14);
        } finally {
            await started.close();
        }
    });
});

test('mis_clubes returns only Clubes where caller is in encargados_club and [] for players without clubs', async () => {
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
            const tokenJugador = await registerPlayer(base, 'jugador_sin_club');
            const tokenEncMulti = await registerPlayer(base, 'enc_multi_club');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_multi_club'), ('olivos', 'enc_multi_club')`,
            );

            // 400 on unexpected param.
            const extra = await callProc(base, 'mis_clubes', {club: 'palermo'}, tokenEncMulti);
            assert.equal(extra.status, 400);
            assert.equal(extra.body.codigo, 'parametros_invalidos');

            // Player with no clubs gets [].
            const none = await callProc(base, 'mis_clubes', {}, tokenJugador);
            assert.equal(none.status, 200);
            assert.deepEqual(none.body, []);

            // Encargado of palermo & olivos gets only those two clubs (ordered by nombre, club).
            const multi = await callProc(base, 'mis_clubes', {}, tokenEncMulti);
            assert.equal(multi.status, 200);
            assert.deepEqual(multi.body, [
                {club: 'olivos', nombre: 'Olivos Pádel Club'},
                {club: 'palermo', nombre: 'Pádel Palermo'},
            ]);
        } finally {
            await started.close();
        }
    });
});

test('agenda enforces 403 no_autorizado, returns horario/canchas/reservas with hora_fin, a_nombre_de, partida.anotados, and supports Encargado reservar/cancelar', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenJugador = await registerPlayer(base, 'jugador_agenda');
            const tokenJugador2 = await registerPlayer(base, 'jugador_agenda_2');
            const tokenEncPalermo = await registerPlayer(base, 'enc_agenda_palermo');
            const tokenEncHollywood = await registerPlayer(base, 'enc_agenda_hollywood');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_agenda_palermo'), ('hollywood', 'enc_agenda_hollywood')`,
            );

            const {rows: [clock]} = await validatedPool.query(
                `SELECT (
                    SELECT (localtimestamp::date + offset_dias)
                    FROM generate_series(1, 14) AS offset_dias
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

            // 400 parametros_invalidos on invalid fecha or extra param.
            const badFecha = await callProc(base, 'agenda', {club: 'palermo', fecha: '2026-02-30'}, tokenEncPalermo);
            assert.equal(badFecha.status, 400);
            assert.equal(badFecha.body.codigo, 'parametros_invalidos');

            const extra = await callProc(base, 'agenda', {club: 'palermo', fecha: clock.proximo_habil, x: 1}, tokenEncPalermo);
            assert.equal(extra.status, 400);
            assert.equal(extra.body.codigo, 'parametros_invalidos');

            // 403 no_autorizado for regular player, Encargado of another club, and non-existent club.
            for (const [club, token] of [
                ['palermo', tokenJugador],
                ['palermo', tokenEncHollywood],
                ['inexistente', tokenEncPalermo],
            ]) {
                const denied = await callProc(base, 'agenda', {club, fecha: clock.proximo_habil}, token);
                assert.equal(denied.status, 403);
                assert.equal(denied.body.codigo, 'no_autorizado');
            }

            // Closed day (Palermo Sunday) -> horario: null, canchas ordered, reservas: [].
            const closed = await callProc(base, 'agenda', {club: 'palermo', fecha: clock.proximo_domingo}, tokenEncPalermo);
            assert.equal(closed.status, 200);
            assert.deepEqual(closed.body, {
                horario: null,
                canchas: [
                    {cancha: 1, nombre: 'Cancha 1'},
                    {cancha: 2, nombre: 'Cancha 2'},
                ],
                reservas: [],
            });

            // 1. Player reserves Cancha 1 at 19:00 for 3 blocks (19:00 - 20:30) and has SQL-seeded Partida with 2 jugadores.
            const playerRes = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 3,
            }, tokenJugador);
            assert.equal(playerRes.status, 200);

            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '19:00')`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '19:00', 'jugador_agenda', 1),
                        ('palermo', 1, $1, '19:00', 'jugador_agenda_2', 2)`,
                [clock.proximo_habil],
            );

            // 2. Encargado reserves Cancha 2 at 23:00 for 2 blocks (23:00 - 24:00) with a_nombre_de.
            const encNamed = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.proximo_habil,
                hora_inicio: '23:00',
                bloques: 2,
                a_nombre_de: 'Teléfono Carlos',
            }, tokenEncPalermo);
            assert.equal(encNamed.status, 200);

            // 3. Encargado reserves Cancha 2 at 21:00 for 2 blocks with whitespace a_nombre_de -> stored as null.
            const encBlank = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.proximo_habil,
                hora_inicio: '21:00',
                bloques: 2,
                a_nombre_de: '   ',
            }, tokenEncPalermo);
            assert.equal(encBlank.status, 200);

            const open = await callProc(base, 'agenda', {club: 'palermo', fecha: clock.proximo_habil}, tokenEncPalermo);
            assert.equal(open.status, 200);
            assert.deepEqual(open.body, {
                horario: {apertura: '08:00', cierre: '24:00'},
                canchas: [
                    {cancha: 1, nombre: 'Cancha 1'},
                    {cancha: 2, nombre: 'Cancha 2'},
                ],
                reservas: [
                    {
                        club: 'palermo',
                        cancha: 1,
                        fecha: clock.proximo_habil,
                        hora_inicio: '19:00',
                        hora_fin: '20:30',
                        titular: 'jugador_agenda',
                        a_nombre_de: null,
                        partida: {anotados: 2},
                    },
                    {
                        club: 'palermo',
                        cancha: 2,
                        fecha: clock.proximo_habil,
                        hora_inicio: '21:00',
                        hora_fin: '22:00',
                        titular: 'enc_agenda_palermo',
                        a_nombre_de: null,
                        partida: null,
                    },
                    {
                        club: 'palermo',
                        cancha: 2,
                        fecha: clock.proximo_habil,
                        hora_inicio: '23:00',
                        hora_fin: '24:00',
                        titular: 'enc_agenda_palermo',
                        a_nombre_de: 'Teléfono Carlos',
                        partida: null,
                    },
                ],
            });

            // Encargado cancels jugador_agenda's reservation (with Partida and Jugadores).
            const cancelPlayerRes = await callProc(base, 'cancelar_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenEncPalermo);
            assert.equal(cancelPlayerRes.status, 200);
            assert.deepEqual(cancelPlayerRes.body, {});

            const afterCancel = await callProc(base, 'agenda', {club: 'palermo', fecha: clock.proximo_habil}, tokenEncPalermo);
            assert.equal(afterCancel.status, 200);
            assert.equal(afterCancel.body.reservas.length, 2);
            assert.equal(
                afterCancel.body.reservas.some(r => r.cancha === 1 && r.hora_inicio === '19:00'),
                false,
            );
        } finally {
            await started.close();
        }
    });
});

test('guardar_cancha creates and renames Canchas, enforces 403 no_autorizado and 400 parametros_invalidos', async () => {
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
            const tokenJugador = await registerPlayer(base, 'jugador_cancha');
            const tokenEncPalermo = await registerPlayer(base, 'enc_cancha_palermo');
            const tokenEncHollywood = await registerPlayer(base, 'enc_cancha_hollywood');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_cancha_palermo'), ('hollywood', 'enc_cancha_hollywood')`,
            );

            // 400 parametros_invalidos: non-positive cancha, blank nombre, extra field.
            for (const badBody of [
                {club: 'palermo', cancha: 0, nombre: 'Cancha 0'},
                {club: 'palermo', cancha: 3, nombre: '   '},
                {club: 'palermo', cancha: 3, nombre: 'Cancha 3', extra: true},
            ]) {
                const bad = await callProc(base, 'guardar_cancha', badBody, tokenEncPalermo);
                assert.equal(bad.status, 400);
                assert.equal(bad.body.codigo, 'parametros_invalidos');
                assert.ok(Array.isArray(bad.body.problems) && bad.body.problems.length > 0);
            }

            // 403 no_autorizado: regular player, Encargado of another club, non-existent club.
            for (const [club, token] of [
                ['palermo', tokenJugador],
                ['palermo', tokenEncHollywood],
                ['no_existe', tokenEncPalermo],
            ]) {
                const denied = await callProc(base, 'guardar_cancha', {
                    club,
                    cancha: 3,
                    nombre: 'Cancha 3',
                }, token);
                assert.equal(denied.status, 403);
                assert.equal(denied.body.codigo, 'no_autorizado');
            }

            // Create new Cancha 3 in palermo.
            const created = await callProc(base, 'guardar_cancha', {
                club: 'palermo',
                cancha: 3,
                nombre: '  Cancha Central  ',
            }, tokenEncPalermo);
            assert.equal(created.status, 200);
            assert.deepEqual(created.body, {});

            // Rename existing Cancha 2 in palermo.
            const renamed = await callProc(base, 'guardar_cancha', {
                club: 'palermo',
                cancha: 2,
                nombre: 'Cancha Techada',
            }, tokenEncPalermo);
            assert.equal(renamed.status, 200);
            assert.deepEqual(renamed.body, {});

            const {rows} = await validatedPool.query(
                `SELECT cancha, nombre
                 FROM ssot.canchas
                 WHERE club = 'palermo'
                 ORDER BY cancha`,
            );
            assert.deepEqual(rows, [
                {cancha: 1, nombre: 'Cancha 1'},
                {cancha: 2, nombre: 'Cancha Techada'},
                {cancha: 3, nombre: 'Cancha Central'},
            ]);
        } finally {
            await started.close();
        }
    });
});

test('guardar_horario creates, replaces, deletes (closed), validates 400/403/409, accepts 24:00, and never touches existing Reservas', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenJugador = await registerPlayer(base, 'jugador_horario');
            const tokenEncPalermo = await registerPlayer(base, 'enc_horario_palermo');
            const tokenEncHollywood = await registerPlayer(base, 'enc_horario_hollywood');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_horario_palermo'), ('hollywood', 'enc_horario_hollywood')`,
            );

            // 400 parametros_invalidos: invalid dia_semana (0, 8), non-:00/:30 time, extra key.
            for (const badBody of [
                {club: 'palermo', dia_semana: 0, apertura: '09:00', cierre: '22:00'},
                {club: 'palermo', dia_semana: 8, apertura: '09:00', cierre: '22:00'},
                {club: 'palermo', dia_semana: 1, apertura: '09:15', cierre: '22:00'},
                {club: 'palermo', dia_semana: 1, apertura: '09:00', cierre: '22:45'},
                {club: 'palermo', dia_semana: 1, apertura: '09:00', cierre: '25:00'},
                {club: 'palermo', dia_semana: 1, apertura: '09:00', cierre: '22:00', extra: 1},
            ]) {
                const bad = await callProc(base, 'guardar_horario', badBody, tokenEncPalermo);
                assert.equal(bad.status, 400);
                assert.equal(bad.body.codigo, 'parametros_invalidos');
                assert.ok(Array.isArray(bad.body.problems) && bad.body.problems.length > 0);
            }

            // 403 no_autorizado
            for (const [club, token] of [
                ['palermo', tokenJugador],
                ['palermo', tokenEncHollywood],
                ['inexistente', tokenEncPalermo],
            ]) {
                const denied = await callProc(base, 'guardar_horario', {
                    club,
                    dia_semana: 7,
                    apertura: '10:00',
                    cierre: '20:00',
                }, token);
                assert.equal(denied.status, 403);
                assert.equal(denied.body.codigo, 'no_autorizado');
            }

            // 409 horario_incompleto (only apertura or only cierre)
            for (const partialBody of [
                {club: 'palermo', dia_semana: 7, apertura: '10:00'},
                {club: 'palermo', dia_semana: 7, apertura: '10:00', cierre: null},
                {club: 'palermo', dia_semana: 7, cierre: '22:00'},
                {club: 'palermo', dia_semana: 7, apertura: null, cierre: '22:00'},
            ]) {
                const incomplete = await callProc(base, 'guardar_horario', partialBody, tokenEncPalermo);
                assert.equal(incomplete.status, 409);
                assert.equal(incomplete.body.codigo, 'horario_incompleto');
            }

            // 409 cierre_antes_de_apertura (cierre < apertura and cierre == apertura)
            for (const [apertura, cierre] of [['22:00', '09:00'], ['10:00', '10:00']]) {
                const reversed = await callProc(base, 'guardar_horario', {
                    club: 'palermo',
                    dia_semana: 1,
                    apertura,
                    cierre,
                }, tokenEncPalermo);
                assert.equal(reversed.status, 409);
                assert.equal(reversed.body.codigo, 'cierre_antes_de_apertura');
            }

            // Create Sunday (dia_semana 7, previously closed on palermo) with cierre = '24:00'.
            const createSun = await callProc(base, 'guardar_horario', {
                club: 'palermo',
                dia_semana: 7,
                apertura: '10:00',
                cierre: '24:00',
            }, tokenEncPalermo);
            assert.equal(createSun.status, 200);
            assert.deepEqual(createSun.body, {});

            // Find next Monday (dia_semana 1) and seed an existing Reserva at 08:00-09:00 with Partida.
            const {rows: [clock]} = await validatedPool.query(
                `SELECT (
                    SELECT (localtimestamp::date + offset_dias)
                    FROM generate_series(1, 14) AS offset_dias
                    WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 1
                    LIMIT 1
                ) AS proximo_lunes`,
            );
            const res = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_lunes,
                hora_inicio: '08:00',
                bloques: 2,
            }, tokenJugador);
            assert.equal(res.status, 200);
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '08:00')`,
                [clock.proximo_lunes],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '08:00', 'jugador_horario', 1)`,
                [clock.proximo_lunes],
            );

            // Replace Monday horario to 11:00-21:00 (leaving 08:00 reservation outside the new schedule).
            const replaceMon = await callProc(base, 'guardar_horario', {
                club: 'palermo',
                dia_semana: 1,
                apertura: '11:00',
                cierre: '21:00',
            }, tokenEncPalermo);
            assert.equal(replaceMon.status, 200);
            assert.deepEqual(replaceMon.body, {});

            const {rows: monRows} = await validatedPool.query(
                `SELECT apertura, cierre FROM ssot.horarios WHERE club = 'palermo' AND dia_semana = 1`,
            );
            assert.deepEqual(monRows, [{apertura: '11:00', cierre: '21:00'}]);

            // Delete Sunday via omitted fields, and delete Monday via explicit nulls.
            const delSun = await callProc(base, 'guardar_horario', {
                club: 'palermo',
                dia_semana: 7,
            }, tokenEncPalermo);
            assert.equal(delSun.status, 200);
            assert.deepEqual(delSun.body, {});

            const delMon = await callProc(base, 'guardar_horario', {
                club: 'palermo',
                dia_semana: 1,
                apertura: null,
                cierre: null,
            }, tokenEncPalermo);
            assert.equal(delMon.status, 200);
            assert.deepEqual(delMon.body, {});

            const {rows: remainingDays} = await validatedPool.query(
                `SELECT dia_semana FROM ssot.horarios WHERE club = 'palermo' AND dia_semana IN (1, 7)`,
            );
            assert.deepEqual(remainingDays, []);

            // Existing Reserva, Bloques, Partida, and Jugadores are completely untouched!
            const {rows: reservasAfter} = await validatedPool.query(
                `SELECT club, cancha, fecha, hora_inicio, titular FROM ssot.reservas WHERE club = 'palermo' AND fecha = $1`,
                [clock.proximo_lunes],
            );
            assert.deepEqual(reservasAfter, [{
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_lunes,
                hora_inicio: '08:00',
                titular: 'jugador_horario',
            }]);
            const {rows: bloquesAfter} = await validatedPool.query(
                `SELECT hora FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 ORDER BY hora`,
                [clock.proximo_lunes],
            );
            assert.deepEqual(bloquesAfter, [{hora: '08:00'}, {hora: '08:30'}]);
            const {rows: jugadoresAfter} = await validatedPool.query(
                `SELECT usuario, orden FROM ssot.partida_jugadores WHERE club = 'palermo' AND cancha = 1 AND fecha = $1`,
                [clock.proximo_lunes],
            );
            assert.deepEqual(jugadoresAfter, [{usuario: 'jugador_horario', orden: 1}]);
        } finally {
            await started.close();
        }
    });
});

test('abrir_partida enforces 404 reserva_inexistente, 403 no_es_titular, 409 ya_empezo, 409 ya_tiene_partida, and puts creator at orden 1', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenTitular = await registerPlayer(base, 'jugador_abre_1');
            const tokenOtro = await registerPlayer(base, 'jugador_abre_2');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                            LIMIT 1
                        ) AS proximo_habil`,
            );

            // 404 reserva_inexistente
            const missing = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenTitular);
            assert.equal(missing.status, 404);
            assert.equal(missing.body.codigo, 'reserva_inexistente');

            // Create future reservation owned by jugador_abre_1
            const reserved = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 2,
            }, tokenTitular);
            assert.equal(reserved.status, 200);

            // 403 no_es_titular
            const notOwner = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenOtro);
            assert.equal(notOwner.status, 403);
            assert.equal(notOwner.body.codigo, 'no_es_titular');

            // 409 ya_empezo (started reservation seeded today at 00:00)
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_abre_1', NULL)`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00', '00:00'), ('palermo', 1, $1, '00:30', '00:00')`,
                [clock.hoy],
            );
            const startedRes = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
            }, tokenTitular);
            assert.equal(startedRes.status, 409);
            assert.equal(startedRes.body.codigo, 'ya_empezo');

            // 200 {} opens Partida and puts creator at orden = 1
            const opened = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenTitular);
            assert.equal(opened.status, 200);
            assert.deepEqual(opened.body, {});

            const {rows: pjRows} = await validatedPool.query(
                `SELECT usuario, orden
                 FROM ssot.partida_jugadores
                 WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00'`,
                [clock.proximo_habil],
            );
            assert.deepEqual(pjRows, [{usuario: 'jugador_abre_1', orden: 1}]);

            // 409 ya_tiene_partida
            const duplicate = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenTitular);
            assert.equal(duplicate.status, 409);
            assert.equal(duplicate.body.codigo, 'ya_tiene_partida');
        } finally {
            await started.close();
        }
    });
});

test('unirse and salir enforce all error codes, preserve arrival orden without renumbering, and serialize concurrent 4th slot joins', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenJ1 = await registerPlayer(base, 'jugador_u1');
            const tokenJ2 = await registerPlayer(base, 'jugador_u2');
            const tokenJ3 = await registerPlayer(base, 'jugador_u3');
            const tokenJ4 = await registerPlayer(base, 'jugador_u4');
            const tokenJ5 = await registerPlayer(base, 'jugador_u5');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
                            WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                            LIMIT 1
                        ) AS proximo_habil`,
            );

            // 404 partida_inexistente on both unirse and salir
            const unirseMissing = await callProc(base, 'unirse', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenJ2);
            assert.equal(unirseMissing.status, 404);
            assert.equal(unirseMissing.body.codigo, 'partida_inexistente');

            const salirMissing = await callProc(base, 'salir', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenJ2);
            assert.equal(salirMissing.status, 404);
            assert.equal(salirMissing.body.codigo, 'partida_inexistente');

            // Seed started Partida today at 00:00 -> 409 ya_empezo on unirse and salir
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_u1', NULL)`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00', '00:00'), ('palermo', 1, $1, '00:30', '00:00')`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00')`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_u1', 1),
                        ('palermo', 1, $1, '00:00', 'jugador_u2', 2)`,
                [clock.hoy],
            );

            const unirseStarted = await callProc(base, 'unirse', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
            }, tokenJ3);
            assert.equal(unirseStarted.status, 409);
            assert.equal(unirseStarted.body.codigo, 'ya_empezo');

            const salirStarted = await callProc(base, 'salir', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
            }, tokenJ2);
            assert.equal(salirStarted.status, 409);
            assert.equal(salirStarted.body.codigo, 'ya_empezo');

            // Future reservation + Partida by jugador_u1
            const resOk = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 2,
            }, tokenJ1);
            assert.equal(resOk.status, 200);
            const openOk = await callProc(base, 'abrir_partida', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            }, tokenJ1);
            assert.equal(openOk.status, 200);

            const key = {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
            };

            // 409 es_el_creador when creator tries salir; 409 no_anotado when non-member tries salir
            const salirCreator = await callProc(base, 'salir', key, tokenJ1);
            assert.equal(salirCreator.status, 409);
            assert.equal(salirCreator.body.codigo, 'es_el_creador');

            const salirNotJoined = await callProc(base, 'salir', key, tokenJ2);
            assert.equal(salirNotJoined.status, 409);
            assert.equal(salirNotJoined.body.codigo, 'no_anotado');

            // 409 ya_anotado when creator tries unirse
            const unirseCreator = await callProc(base, 'unirse', key, tokenJ1);
            assert.equal(unirseCreator.status, 409);
            assert.equal(unirseCreator.body.codigo, 'ya_anotado');

            // J2 and J3 join -> orden 2 and 3; J2 already joined -> 409 ya_anotado
            assert.equal((await callProc(base, 'unirse', key, tokenJ2)).status, 200);
            assert.equal((await callProc(base, 'unirse', key, tokenJ3)).status, 200);
            const unirseTwice = await callProc(base, 'unirse', key, tokenJ2);
            assert.equal(unirseTwice.status, 409);
            assert.equal(unirseTwice.body.codigo, 'ya_anotado');

            // J2 leaves -> J3 retains orden = 3 (no renumbering!)
            const salirJ2 = await callProc(base, 'salir', key, tokenJ2);
            assert.equal(salirJ2.status, 200);
            assert.deepEqual(salirJ2.body, {});

            const {rows: afterLeave} = await validatedPool.query(
                `SELECT usuario, orden
                 FROM ssot.partida_jugadores
                 WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00'
                 ORDER BY orden`,
                [clock.proximo_habil],
            );
            assert.deepEqual(afterLeave, [
                {usuario: 'jugador_u1', orden: 1},
                {usuario: 'jugador_u3', orden: 3},
            ]);

            // J4 joins -> gets orden = max(orden) + 1 = 4 (preserving arrival order after J3!)
            assert.equal((await callProc(base, 'unirse', key, tokenJ4)).status, 200);
            const {rows: afterJ4} = await validatedPool.query(
                `SELECT usuario, orden
                 FROM ssot.partida_jugadores
                 WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00'
                 ORDER BY orden`,
                [clock.proximo_habil],
            );
            assert.deepEqual(afterJ4, [
                {usuario: 'jugador_u1', orden: 1},
                {usuario: 'jugador_u3', orden: 3},
                {usuario: 'jugador_u4', orden: 4},
            ]);

            // Concurrent unirse for the 4th slot (J2 vs J5): exactly 1 wins (200), 1 gets 409 partida_llena
            const [raceA, raceB] = await Promise.all([
                callProc(base, 'unirse', key, tokenJ2),
                callProc(base, 'unirse', key, tokenJ5),
            ]);
            const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
            assert.deepEqual(statuses, [200, 409]);
            const loser = raceA.status === 409 ? raceA : raceB;
            assert.equal(loser.body.codigo, 'partida_llena');
        } finally {
            await started.close();
        }
    });
});

test('listar_partidas_abiertas filters by locality and optional fecha, orders jugadores by orden, and excludes started and full Partidas', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenViewer = await registerPlayer(base, 'jugador_lista_v');
            await registerPlayer(base, 'jugador_lista_1');
            await registerPlayer(base, 'jugador_lista_2');
            await registerPlayer(base, 'jugador_lista_3');
            await registerPlayer(base, 'jugador_lista_4');

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date + 1) AS manana,
                        (localtimestamp::date + 2) AS pasado`,
            );

            // 1. Started today at 00:00 in Palermo -> MUST be excluded
            // 2. Future open (2/4 with gapped orden 1, 3) in Palermo on manana (3 blocks)
            // 3. Future full (4/4) in Palermo on manana -> MUST be excluded
            // 4. Future open (1/4) in Hollywood (Palermo locality) on pasado (2 blocks)
            // 5. Future open (1/4) in Olivos (Vicente López) on manana -> excluded when querying Palermo
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_lista_1', NULL),
                        ('palermo', 1, $2, '18:00', 'jugador_lista_1', NULL),
                        ('palermo', 2, $2, '19:00', 'jugador_lista_1', NULL),
                        ('hollywood', 1, $3, '20:00', 'jugador_lista_2', NULL),
                        ('olivos', 1, $2, '19:00', 'jugador_lista_3', NULL)`,
                [clock.hoy, clock.manana, clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00', '00:00'), ('palermo', 1, $1, '00:30', '00:00'),
                        ('palermo', 1, $2, '18:00', '18:00'), ('palermo', 1, $2, '18:30', '18:00'), ('palermo', 1, $2, '19:00', '18:00'),
                        ('palermo', 2, $2, '19:00', '19:00'), ('palermo', 2, $2, '19:30', '19:00'),
                        ('hollywood', 1, $3, '20:00', '20:00'), ('hollywood', 1, $3, '20:30', '20:00'),
                        ('olivos', 1, $2, '19:00', '19:00'), ('olivos', 1, $2, '19:30', '19:00')`,
                [clock.hoy, clock.manana, clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '00:00'),
                        ('palermo', 1, $2, '18:00'),
                        ('palermo', 2, $2, '19:00'),
                        ('hollywood', 1, $3, '20:00'),
                        ('olivos', 1, $2, '19:00')`,
                [clock.hoy, clock.manana, clock.pasado],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '00:00', 'jugador_lista_1', 1),
                        ('palermo', 1, $2, '18:00', 'jugador_lista_3', 3),
                        ('palermo', 1, $2, '18:00', 'jugador_lista_1', 1),
                        ('palermo', 2, $2, '19:00', 'jugador_lista_1', 1),
                        ('palermo', 2, $2, '19:00', 'jugador_lista_2', 2),
                        ('palermo', 2, $2, '19:00', 'jugador_lista_3', 3),
                        ('palermo', 2, $2, '19:00', 'jugador_lista_4', 4),
                        ('hollywood', 1, $3, '20:00', 'jugador_lista_2', 1),
                        ('olivos', 1, $2, '19:00', 'jugador_lista_3', 1)`,
                [clock.hoy, clock.manana, clock.pasado],
            );

            // Without fecha -> returns both open Partidas in Palermo across dates
            const allPalermo = await callProc(base, 'listar_partidas_abiertas', {
                provincia: 'caba',
                localidad: 'palermo',
            }, tokenViewer);
            assert.equal(allPalermo.status, 200);
            assert.deepEqual(allPalermo.body, [
                {
                    club: 'palermo',
                    cancha: 1,
                    fecha: clock.manana,
                    hora_inicio: '18:00',
                    bloques: 3,
                    nombre_club: 'Pádel Palermo',
                    nombre_cancha: 'Cancha 1',
                    jugadores: ['jugador_lista_1', 'jugador_lista_3'],
                },
                {
                    club: 'hollywood',
                    cancha: 1,
                    fecha: clock.pasado,
                    hora_inicio: '20:00',
                    bloques: 2,
                    nombre_club: 'Hollywood Pádel',
                    nombre_cancha: 'Cancha Central',
                    jugadores: ['jugador_lista_2'],
                },
            ]);

            // With fecha -> filters to only that day
            const onlyPasado = await callProc(base, 'listar_partidas_abiertas', {
                provincia: 'caba',
                localidad: 'palermo',
                fecha: clock.pasado,
            }, tokenViewer);
            assert.equal(onlyPasado.status, 200);
            assert.deepEqual(onlyPasado.body, [
                {
                    club: 'hollywood',
                    cancha: 1,
                    fecha: clock.pasado,
                    hora_inicio: '20:00',
                    bloques: 2,
                    nombre_club: 'Hollywood Pádel',
                    nombre_cancha: 'Cancha Central',
                    jugadores: ['jugador_lista_2'],
                },
            ]);
        } finally {
            await started.close();
        }
    });
});

test('cambiar_horario_reserva validates existence, Encargado authorization, and atomically replaces Reserva', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenTitular = await registerPlayer(base, 'jugador_resched_1');
            const tokenEncPalermo = await registerPlayer(base, 'enc_resched_palermo');
            const tokenEncHollywood = await registerPlayer(base, 'enc_resched_hollywood');

            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_resched_palermo'), ('hollywood', 'enc_resched_hollywood')`,
            );

            const {rows: [clock]} = await validatedPool.query(
                `SELECT (
                    SELECT (localtimestamp::date + offset_dias)
                    FROM generate_series(1, 14) AS offset_dias
                    WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                    LIMIT 1
                ) AS proximo_habil`,
            );

            // 404 reserva_inexistente
            const missing = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                nuevo_inicio: '20:00',
                nuevo_fin: '21:00',
            }, tokenEncPalermo);
            assert.equal(missing.status, 404);
            assert.equal(missing.body.codigo, 'reserva_inexistente');

            // Create reservation owned by jugador_resched_1 at 18:00-19:00
            const created = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                bloques: 2,
                a_nombre_de: 'Grupo Martes',
            }, tokenTitular);
            assert.equal(created.status, 200);

            // 403 no_autorizado for titular (not encargado) and encargado of another club
            const unauthTitular = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '20:00',
                nuevo_fin: '21:30',
            }, tokenTitular);
            assert.equal(unauthTitular.status, 403);
            assert.equal(unauthTitular.body.codigo, 'no_autorizado');

            const unauthOtherClub = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '20:00',
                nuevo_fin: '21:30',
            }, tokenEncHollywood);
            assert.equal(unauthOtherClub.status, 403);
            assert.equal(unauthOtherClub.body.codigo, 'no_autorizado');

            // 200 replaces reservation at 20:00-21:30 preserving titular and a_nombre_de
            const moved = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '20:00',
                nuevo_fin: '21:30',
            }, tokenEncPalermo);
            assert.equal(moved.status, 200);
            assert.deepEqual(moved.body, {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '20:00',
            });

            const {rows: oldRows} = await validatedPool.query(
                `SELECT 1 FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '18:00'`,
                [clock.proximo_habil],
            );
            assert.equal(oldRows.length, 0);

            const {rows: newRows} = await validatedPool.query(
                `SELECT titular, a_nombre_de FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '20:00'`,
                [clock.proximo_habil],
            );
            assert.deepEqual(newRows, [{titular: 'jugador_resched_1', a_nombre_de: 'Grupo Martes'}]);

            const {rows: newBlocks} = await validatedPool.query(
                `SELECT hora FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '20:00' ORDER BY hora`,
                [clock.proximo_habil],
            );
            assert.deepEqual(newBlocks.map(b => b.hora), ['20:00', '20:30', '21:00']);
        } finally {
            await started.close();
        }
    });
});

test('cambiar_horario_reserva enforces duracion_minima, fuera_de_ventana, ya_empezo (existing & new start), and fuera_de_horario', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenEncPalermo = await registerPlayer(base, 'enc_palermo_rules');
            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_palermo_rules')`,
            );

            const {rows: [clock]} = await validatedPool.query(
                `SELECT localtimestamp::date AS hoy,
                        (localtimestamp::date - 1) AS ayer,
                        (localtimestamp::date + 15) AS pasado_limite,
                        EXTRACT(ISODOW FROM localtimestamp::date)::int AS dow_hoy,
                        (
                            SELECT (localtimestamp::date + offset_dias)
                            FROM generate_series(1, 14) AS offset_dias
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

            // Seed valid reservation on proximo_habil 18:00-19:00
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '18:00', 'ana', NULL),
                        ('palermo', 1, $2, '18:00', 'ana', NULL),
                        ('palermo', 1, $3, '18:00', 'ana', NULL),
                        ('palermo', 1, $4, '18:00', 'ana', NULL),
                        ('palermo', 1, $5, '00:00', 'ana', NULL)`,
                [clock.proximo_habil, clock.ayer, clock.pasado_limite, clock.proximo_domingo, clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '18:00', '18:00'), ('palermo', 1, $1, '18:30', '18:00'),
                        ('palermo', 1, $2, '18:00', '18:00'), ('palermo', 1, $2, '18:30', '18:00'),
                        ('palermo', 1, $3, '18:00', '18:00'), ('palermo', 1, $3, '18:30', '18:00'),
                        ('palermo', 1, $4, '18:00', '18:00'), ('palermo', 1, $4, '18:30', '18:00'),
                        ('palermo', 1, $5, '00:00', '00:00'), ('palermo', 1, $5, '00:30', '00:00')`,
                [clock.proximo_habil, clock.ayer, clock.pasado_limite, clock.proximo_domingo, clock.hoy],
            );

            // 409 duracion_minima: 1 block (30 min) and nuevo_fin <= nuevo_inicio
            const oneBlock = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '19:00',
                nuevo_fin: '19:30',
            }, tokenEncPalermo);
            assert.equal(oneBlock.status, 409);
            assert.equal(oneBlock.body.codigo, 'duracion_minima');

            const reversed = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '20:00',
                nuevo_fin: '19:00',
            }, tokenEncPalermo);
            assert.equal(reversed.status, 409);
            assert.equal(reversed.body.codigo, 'duracion_minima');

            // 409 fuera_de_ventana (ayer & hoy + 15)
            const pastDay = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.ayer,
                hora_inicio: '18:00',
                nuevo_inicio: '19:00',
                nuevo_fin: '20:00',
            }, tokenEncPalermo);
            assert.equal(pastDay.status, 409);
            assert.equal(pastDay.body.codigo, 'fuera_de_ventana');

            const tooFar = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.pasado_limite,
                hora_inicio: '18:00',
                nuevo_inicio: '19:00',
                nuevo_fin: '20:00',
            }, tokenEncPalermo);
            assert.equal(tooFar.status, 409);
            assert.equal(tooFar.body.codigo, 'fuera_de_ventana');

            // 409 ya_empezo: existing reservation already started (today 00:00)
            const existingStarted = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.hoy,
                hora_inicio: '00:00',
                nuevo_inicio: '22:00',
                nuevo_fin: '23:00',
            }, tokenEncPalermo);
            assert.equal(existingStarted.status, 409);
            assert.equal(existingStarted.body.codigo, 'ya_empezo');

            // 409 ya_empezo: future-today reservation moved to an already-started nuevo_inicio (today 00:00)
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 2, $1, '23:00', 'ana', NULL)`,
                [clock.hoy],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 2, $1, '23:00', '23:00'), ('palermo', 2, $1, '23:30', '23:00')`,
                [clock.hoy],
            );
            // Note: only valid if hoy isn't already 23:00+; if hoy is 23:xx then existingStarted covers ya_empezo,
            // and 23:00 would also fail ya_empezo cleanly; if hoy is <23:00 then nuevo_inicio '00:00' specifically triggers it!
            const moveToStarted = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 2,
                fecha: clock.hoy,
                hora_inicio: '23:00',
                nuevo_inicio: '00:00',
                nuevo_fin: '01:00',
            }, tokenEncPalermo);
            assert.equal(moveToStarted.status, 409);
            assert.equal(moveToStarted.body.codigo, 'ya_empezo');

            // 409 fuera_de_horario: closed day (Palermo Sunday)
            const closedDay = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_domingo,
                hora_inicio: '18:00',
                nuevo_inicio: '19:00',
                nuevo_fin: '20:00',
            }, tokenEncPalermo);
            assert.equal(closedDay.status, 409);
            assert.equal(closedDay.body.codigo, 'fuera_de_horario');

            // 409 fuera_de_horario: before apertura (Palermo opens 08:00)
            const beforeOpen = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '07:30',
                nuevo_fin: '09:00',
            }, tokenEncPalermo);
            assert.equal(beforeOpen.status, 409);
            assert.equal(beforeOpen.body.codigo, 'fuera_de_horario');

            // 409 fuera_de_horario: after cierre (hollywood closes 23:00 Mon-Fri, 22:00 Sat)
            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('hollywood', 'enc_palermo_rules')`,
            );
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('hollywood', 1, $1, '18:00', 'ana', NULL)`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('hollywood', 1, $1, '18:00', '18:00'), ('hollywood', 1, $1, '18:30', '18:00')`,
                [clock.proximo_habil],
            );
            const afterClose = await callProc(base, 'cambiar_horario_reserva', {
                club: 'hollywood',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '18:00',
                nuevo_inicio: '22:30',
                nuevo_fin: '23:30',
            }, tokenEncPalermo);
            assert.equal(afterClose.status, 409);
            assert.equal(afterClose.body.codigo, 'fuera_de_horario');
        } finally {
            await started.close();
        }
    });
});

test('cambiar_horario_reserva allows self-overlap, translates 23505 overlap with another Reserva to 409 horario_ocupado with rollback, and migrates Partida + Jugadores with exact orden', async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;
            const tokenTitular = await registerPlayer(base, 'jugador_move_titular');
            const tokenJugador3 = await registerPlayer(base, 'jugador_move_3');
            const tokenOtro = await registerPlayer(base, 'jugador_move_otro');
            const tokenEncPalermo = await registerPlayer(base, 'enc_move_palermo');
            await validatedPool.query(
                `INSERT INTO ssot.encargados_club (club, usuario)
                 VALUES ('palermo', 'enc_move_palermo')`,
            );

            const {rows: [clock]} = await validatedPool.query(
                `SELECT (
                    SELECT (localtimestamp::date + offset_dias)
                    FROM generate_series(1, 14) AS offset_dias
                    WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                    LIMIT 1
                ) AS proximo_habil`,
            );

            // Reservation A (to move): Cancha 1, 19:00-20:30 (3 blocks), titular = jugador_move_titular, a_nombre_de = 'Equipo Norte'
            const resA = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                bloques: 3,
                a_nombre_de: 'Equipo Norte',
            }, tokenTitular);
            assert.equal(resA.status, 200);

            // SQL-seeded Partida with non-contiguous orden (1, 3) simulating someone who joined at 2, left, and another joined at 3.
            await validatedPool.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ('palermo', 1, $1, '19:00')`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ('palermo', 1, $1, '19:00', 'jugador_move_titular', 1),
                        ('palermo', 1, $1, '19:00', 'jugador_move_3', 3)`,
                [clock.proximo_habil],
            );

            // Reservation B (blocker): Cancha 1, 21:00-22:00 (2 blocks)
            const resB = await callProc(base, 'reservar', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '21:00',
                bloques: 2,
            }, tokenOtro);
            assert.equal(resB.status, 200);

            // 1. Self-overlap: shift 19:00-20:30 -> 19:30-21:00 (overlaps 19:30, 20:00 with itself!) -> succeeds & migrates Partida + Jugadores!
            const selfShift = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:00',
                nuevo_inicio: '19:30',
                nuevo_fin: '21:00',
            }, tokenEncPalermo);
            assert.equal(selfShift.status, 200);
            assert.deepEqual(selfShift.body, {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:30',
            });

            // Old reservation (19:00) no longer exists anywhere; new reservation (19:30) has exact titular, a_nombre_de, Partida, and Jugadores with orden 1, 3.
            const {rows: oldCheck} = await validatedPool.query(
                `SELECT (SELECT COUNT(*)::int FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS reservas,
                        (SELECT COUNT(*)::int FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS bloques,
                        (SELECT COUNT(*)::int FROM ssot.partidas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS partidas,
                        (SELECT COUNT(*)::int FROM ssot.partida_jugadores WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:00') AS jugadores`,
                [clock.proximo_habil],
            );
            assert.deepEqual(oldCheck, [{reservas: 0, bloques: 0, partidas: 0, jugadores: 0}]);

            const {rows: migratedRes} = await validatedPool.query(
                `SELECT titular, a_nombre_de FROM ssot.reservas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:30'`,
                [clock.proximo_habil],
            );
            assert.deepEqual(migratedRes, [{titular: 'jugador_move_titular', a_nombre_de: 'Equipo Norte'}]);

            const {rows: migratedPartida} = await validatedPool.query(
                `SELECT 1 FROM ssot.partidas WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:30'`,
                [clock.proximo_habil],
            );
            assert.equal(migratedPartida.length, 1);

            const {rows: migratedJugadores} = await validatedPool.query(
                `SELECT usuario, orden FROM ssot.partida_jugadores WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:30' ORDER BY orden`,
                [clock.proximo_habil],
            );
            assert.deepEqual(migratedJugadores, [
                {usuario: 'jugador_move_titular', orden: 1},
                {usuario: 'jugador_move_3', orden: 3},
            ]);

            // 2. Self-overlap with SAME hora_inicio (shorten 19:30-21:00 -> 19:30-20:30) -> succeeds!
            const selfShorten = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:30',
                nuevo_inicio: '19:30',
                nuevo_fin: '20:30',
            }, tokenEncPalermo);
            assert.equal(selfShorten.status, 200);
            assert.equal(selfShorten.body.hora_inicio, '19:30');

            // 3. Overlap with another reservation (B at 21:00-22:00) -> 409 horario_ocupado, full rollback preserving 19:30-20:30 + Partida + Jugadores!
            const overlapB = await callProc(base, 'cambiar_horario_reserva', {
                club: 'palermo',
                cancha: 1,
                fecha: clock.proximo_habil,
                hora_inicio: '19:30',
                nuevo_inicio: '20:00',
                nuevo_fin: '21:30',
            }, tokenEncPalermo);
            assert.equal(overlapB.status, 409);
            assert.equal(overlapB.body.codigo, 'horario_ocupado');

            const {rows: afterRollbackBlocks} = await validatedPool.query(
                `SELECT hora FROM ssot.bloques_reservados WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:30' ORDER BY hora`,
                [clock.proximo_habil],
            );
            assert.deepEqual(afterRollbackBlocks.map(b => b.hora), ['19:30', '20:00']);

            const {rows: afterRollbackJugadores} = await validatedPool.query(
                `SELECT usuario, orden FROM ssot.partida_jugadores WHERE club = 'palermo' AND cancha = 1 AND fecha = $1 AND hora_inicio = '19:30' ORDER BY orden`,
                [clock.proximo_habil],
            );
            assert.deepEqual(afterRollbackJugadores, [
                {usuario: 'jugador_move_titular', orden: 1},
                {usuario: 'jugador_move_3', orden: 3},
            ]);

            // 4. Non-23505 DB errors are rethrown cleanly (not swallowed as horario_ocupado).
            const failingPool = {
                async connect() {
                    return {
                        async query(sql) {
                            if (sql.includes('FROM ssot.reservas')) {
                                return {
                                    rows: [{
                                        titular: 'jugador_move_titular',
                                        a_nombre_de: null,
                                        fuera_de_ventana: false,
                                        ya_empezo: false,
                                        dia_semana: 1,
                                        es_encargado: true,
                                    }],
                                };
                            }
                            if (sql.includes('FROM ssot.horarios')) {
                                return {rows: [{apertura: '08:00', cierre: '24:00'}]};
                            }
                            if (sql.includes('INSERT INTO ssot.reservas')) {
                                throw new Error('simulated reschedule db error');
                            }
                            return {rows: []};
                        },
                        release() {},
                    };
                },
            };
            await assert.rejects(
                () => cambiarHorarioReservaProcedure.handler({
                    db: failingPool,
                    pool: failingPool,
                    user: {id: 'u1', usuario: 'enc_move_palermo', versionSesion: 'v1'},
                    params: {
                        club: 'palermo',
                        cancha: 1,
                        fecha: clock.proximo_habil,
                        hora_inicio: '19:30',
                        nuevo_inicio: '22:00',
                        nuevo_fin: '23:00',
                    },
                }),
                /simulated reschedule db error/,
            );
        } finally {
            await started.close();
        }
    });
});
