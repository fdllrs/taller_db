import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import test from 'node:test';
import {promisify} from 'node:util';
import {requireUser} from 'ssot2026';
import {startPadelServer} from '../dist/server.js';
import {withPadelDatabase} from './helpers/database.mjs';

const execFileAsync = promisify(execFile);
const TEST_SECRET = 'padel-test-jwt-secret-with-more-than-32-bytes';

test('padel entrypoints do not execute side effects on import', async () => {
    const {stdout} = await execFileAsync(
        process.execPath,
        [
            '--input-type=module',
            '-e',
            "const s = await import('./dist/server.js'); const a = await import('./dist/create-admin.js'); const d = await import('./dist/load-data.js'); console.log(typeof s.startPadelServer, typeof a.createPadelAdmin, typeof d.loadPadelData);",
        ],
        {
            env: {
                PATH: process.env['PATH'] ?? '',
                PGHOST: '127.0.0.1',
                PGPORT: '1',
                JWT_SECRET: '',
            },
        },
    );
    assert.equal(stdout.trim(), 'function function function');
});

test('padel sessions run in America/Argentina/Buenos_Aires, Admin manages Club+Canchas+Horario+Encargado, and non-Admin gets 403', async () => {
    await withPadelDatabase(async ({config}) => {
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_test', password: 'padel_admin_password_2026'},
            extraRoutes: (app, _pool, auth) => {
                app.get('/api/test-hook', requireUser(auth), (_req, res) => {
                    res.json({hook: true});
                });
            },
        });
        try {
            // 1. Verify PostgreSQL session runs in America/Argentina/Buenos_Aires.
            const tz = (await started.pool.query(
                `SELECT current_setting('TIMEZONE') AS tz, to_char(now(), 'OF') AS offset`,
            )).rows[0];
            assert.equal(tz.tz, 'America/Argentina/Buenos_Aires');
            assert.equal(tz.offset, '-03');

            const base = `http://127.0.0.1:${started.port}`;
            const send = (path, method = 'GET', body, token) => fetch(`${base}${path}`, {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? {Authorization: `Bearer ${token}`} : {}),
                },
                ...(body === undefined ? {} : {body: JSON.stringify(body)}),
            });

            // Health endpoint works.
            const health = await fetch(`${base}/health`);
            assert.equal(health.status, 200);
            assert.deepEqual(await health.json(), {ok: true});

            // 2. Admin logs in and discovers all 12 entities.
            const loginRes = await send('/api/auth/login', 'POST', {
                usuario: 'admin_test',
                contrasena: 'padel_admin_password_2026',
            });
            assert.equal(loginRes.status, 200);
            const adminToken = (await loginRes.json()).token;

            const discovery = await send('/api/entities', 'GET', undefined, adminToken);
            assert.equal(discovery.status, 200);
            const entityNames = (await discovery.json()).map(e => e.name).sort();
            assert.equal(entityNames.length, 12);

            // Verify FK metadata exposes isName & inComboBox cleanly across lookup entities.
            const clubesEntity = await (await send('/api/entities/clubes', 'GET', undefined, adminToken)).json();
            assert.deepEqual(clubesEntity.foreignKeys, [{
                name: 'localidad',
                entity: 'localidades',
                fields: {provincia: 'provincia', localidad: 'localidad'},
                displayFields: ['provincia', 'localidad', 'nombre'],
                nameFields: ['nombre'],
                comboBoxFields: ['nombre'],
            }]);
            const reservasEntity = await (await send('/api/entities/reservas', 'GET', undefined, adminToken)).json();
            assert.deepEqual(reservasEntity.foreignKeys, [
                {
                    name: 'cancha',
                    entity: 'canchas',
                    fields: {club: 'club', cancha: 'cancha'},
                    displayFields: ['club', 'cancha', 'nombre'],
                    nameFields: ['nombre'],
                    comboBoxFields: ['nombre'],
                },
                {
                    name: 'titular',
                    entity: 'usuarios',
                    fields: {titular: 'usuario'},
                    displayFields: ['usuario'],
                    nameFields: ['usuario'],
                    comboBoxFields: ['usuario'],
                },
            ]);

            // 3. Public registration creates a non-Admin Usuario (Jugador / future Encargado).
            const regRes = await send('/api/auth/register', 'POST', {
                usuario: 'encargado_uno',
                contrasena: 'jugador_password_2026',
            });
            assert.equal(regRes.status, 201);
            const regularToken = (await regRes.json()).token;

            // Non-Admin can access /api/auth/me and custom extraRoutes guarded by requireUser.
            assert.equal((await send('/api/auth/me', 'GET', undefined, regularToken)).status, 200);
            assert.equal((await send('/api/test-hook', 'GET', undefined, regularToken)).status, 200);

            // 4. Non-Admin receives 403 no_autorizado across padel generic CRUD & /api/events.
            for (const [path, method, body] of [
                ['/api/entities', 'GET', undefined],
                ['/api/entities/clubes', 'GET', undefined],
                ['/api/entities/clubes', 'POST', {club: 'x', nombre: 'X', provincia: 'caba', localidad: 'palermo'}],
                ['/api/entities/clubes/delete-check', 'POST', {keys: [{club: 'x'}]}],
                ['/api/entities/clubes/bulk-delete', 'POST', {keys: [{club: 'x'}]}],
                ['/api/events', 'GET', undefined],
            ]) {
                const blocked = await send(path, method, body, regularToken);
                assert.equal(blocked.status, 403, `${method} ${path}`);
                const err = await blocked.json();
                assert.equal(err.codigo, 'no_autorizado', `${method} ${path}`);
            }

            // 5. Admin creates Provincia, Localidad, Club, Canchas, Horario (incl. 19:30 & 24:00), Encargado, and Reserva.
            assert.equal((await send('/api/entities/provincias', 'POST', {
                provincia: 'caba',
                nombre: 'Ciudad Autónoma de Buenos Aires',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/localidades', 'POST', {
                provincia: 'caba',
                localidad: 'palermo',
                nombre: 'Palermo',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/clubes', 'POST', {
                club: 'club_norte',
                nombre: 'Club Norte Pádel',
                provincia: 'caba',
                localidad: 'palermo',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/canchas', 'POST', {
                club: 'club_norte',
                cancha: 1,
                nombre: 'Cancha Central',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/horarios', 'POST', {
                club: 'club_norte',
                dia_semana: 1,
                apertura: '19:30',
                cierre: '24:00',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/encargados_club', 'POST', {
                club: 'club_norte',
                usuario: 'encargado_uno',
            }, adminToken)).status, 204);

            assert.equal((await send('/api/entities/reservas', 'POST', {
                club: 'club_norte',
                cancha: 1,
                fecha: '2026-12-10',
                hora_inicio: '19:30',
                titular: 'encargado_uno',
                a_nombre_de: null,
            }, adminToken)).status, 204);

            // 6. Reading horarios & reservas via CRUD round-trips HH:MM (including 24:00) and YYYY-MM-DD cleanly.
            const horariosRes = await send('/api/entities/horarios', 'GET', undefined, adminToken);
            assert.equal(horariosRes.status, 200);
            const horariosBody = await horariosRes.json();
            assert.deepEqual(horariosBody.rows, [
                {club: 'club_norte', dia_semana: 1, apertura: '19:30', cierre: '24:00'},
            ]);

            // Updating horario with optimistic lock works cleanly.
            const putHorario = await send('/api/entities/horarios', 'PUT', {
                key: {club: 'club_norte', dia_semana: 1},
                row: {club: 'club_norte', dia_semana: 1, apertura: '18:00', cierre: '24:00'},
                version: horariosBody.versions[0],
            }, adminToken);
            assert.equal(putHorario.status, 204);

            const horariosAfter = await (await send('/api/entities/horarios', 'GET', undefined, adminToken)).json();
            assert.deepEqual(horariosAfter.rows, [
                {club: 'club_norte', dia_semana: 1, apertura: '18:00', cierre: '24:00'},
            ]);

            const reservasRes = await send('/api/entities/reservas', 'GET', undefined, adminToken);
            assert.equal(reservasRes.status, 200);
            assert.deepEqual((await reservasRes.json()).rows, [{
                club: 'club_norte',
                cancha: 1,
                fecha: '2026-12-10',
                hora_inicio: '19:30',
                titular: 'encargado_uno',
                a_nombre_de: null,
            }]);

            // Delete-check on cancha decodes dependent reserva PK hora_inicio as HH:MM.
            const deleteCheck = await send('/api/entities/canchas/delete-check', 'POST', {
                keys: [{club: 'club_norte', cancha: 1}],
            }, adminToken);
            assert.equal(deleteCheck.status, 200);
            assert.deepEqual(await deleteCheck.json(), {
                blockers: [{
                    entity: 'reservas',
                    relationship: 'cancha',
                    count: 1,
                    keys: [{club: 'club_norte', cancha: 1, fecha: '2026-12-10', hora_inicio: '19:30'}],
                }],
            });

            // 7. Invalid hora_bloque, invalid fecha, and invalid horario rules are rejected with 400.
            for (const badHorario of [
                {club: 'club_norte', dia_semana: 2, apertura: '19:15', cierre: '23:00'},
                {club: 'club_norte', dia_semana: 2, apertura: '19:00', cierre: '24:30'},
                {club: 'club_norte', dia_semana: 2, apertura: '19:00', cierre: '25:00'},
                {club: 'club_norte', dia_semana: 2, apertura: '22:00', cierre: '20:00'},
                {club: 'club_norte', dia_semana: 8, apertura: '09:00', cierre: '20:00'},
            ]) {
                const res = await send('/api/entities/horarios', 'POST', badHorario, adminToken);
                assert.equal(res.status, 400, JSON.stringify(badHorario));
            }

            for (const badReserva of [
                {club: 'club_norte', cancha: 1, fecha: '2026-02-30', hora_inicio: '19:00', titular: 'encargado_uno', a_nombre_de: null},
                {club: 'club_norte', cancha: 1, fecha: '2026-13-01', hora_inicio: '19:00', titular: 'encargado_uno', a_nombre_de: null},
                {club: 'club_norte', cancha: 1, fecha: '2026-12-11', hora_inicio: '19:15', titular: 'encargado_uno', a_nombre_de: null},
            ]) {
                const res = await send('/api/entities/reservas', 'POST', badReserva, adminToken);
                assert.equal(res.status, 400, JSON.stringify(badReserva));
            }
        } finally {
            await started.close();
        }
    });
});

test('padel server serves Front de Jugadores at /jugadores while keeping Admin Front at / and hiding TS sources', async () => {
    await withPadelDatabase(async ({config}) => {
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_front', password: 'padel_admin_password_2026'},
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;

            const jugadores = await fetch(`${base}/jugadores`, {redirect: 'manual'});
            assert.equal(jugadores.status, 200);
            const html = await jugadores.text();
            assert.match(html, /Bricolage\+Grotesque/);
            assert.match(html, /\/jugadores\/styles\/app\.css/);
            assert.match(html, /\/jugadores\/dist\/main\.js/);

            const jugadoresSlash = await fetch(`${base}/jugadores/?tab=clubes`, {redirect: 'manual'});
            assert.equal(jugadoresSlash.status, 200);

            const cssRes = await fetch(`${base}/jugadores/styles/app.css`);
            assert.equal(cssRes.status, 200);
            assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
            const cssText = await cssRes.text();
            assert.match(cssText, /#39ff14/i);

            const jsRes = await fetch(`${base}/jugadores/dist/main.js`);
            assert.equal(jsRes.status, 200);
            assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);

            // TypeScript sources must not be served publicly.
            const srcLeak = await fetch(`${base}/jugadores/src/main.ts`);
            assert.equal(srcLeak.status, 404);

            // Admin Front stays untouched at /.
            const adminHome = await fetch(`${base}/`);
            assert.equal(adminHome.status, 200);
            const adminHtml = await adminHome.text();
            assert.doesNotMatch(adminHtml, /\/jugadores\/dist\/main\.js/);
            assert.doesNotMatch(adminHtml, /\/clubes\/dist\/main\.js/);
        } finally {
            await started.close();
        }
    });
});

test('padel server serves Front de Clubes at /clubes, hides TS sources, and omits non-procedure /jugadores/ventana and /clubes/reloj routes', async () => {
    await withPadelDatabase(async ({config}) => {
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_clubes_front', password: 'padel_admin_password_2026'},
        });
        try {
            const base = `http://127.0.0.1:${started.port}`;

            const clubes = await fetch(`${base}/clubes`, {redirect: 'manual'});
            assert.equal(clubes.status, 200);
            const html = await clubes.text();
            assert.match(html, /Bricolage\+Grotesque/);
            assert.match(html, /\/clubes\/styles\/app\.css/);
            assert.match(html, /\/clubes\/dist\/main\.js/);

            const clubesSlash = await fetch(`${base}/clubes/?vista=agenda`, {redirect: 'manual'});
            assert.equal(clubesSlash.status, 200);

            const cssRes = await fetch(`${base}/clubes/styles/app.css`);
            assert.equal(cssRes.status, 200);
            assert.match(cssRes.headers.get('content-type') ?? '', /text\/css/);
            const cssText = await cssRes.text();
            assert.match(cssText, /#39ff14/i);
            assert.match(cssText, /#ff3b5c/i);

            const jsRes = await fetch(`${base}/clubes/dist/main.js`);
            assert.equal(jsRes.status, 200);
            assert.match(jsRes.headers.get('content-type') ?? '', /javascript/);

            const srcLeak = await fetch(`${base}/clubes/src/main.ts`);
            assert.equal(srcLeak.status, 404);

            const sharedJsRes = await fetch(`${base}/front-shared/dist/nav.js`);
            assert.equal(sharedJsRes.status, 200);
            assert.match(sharedJsRes.headers.get('content-type') ?? '', /javascript/);
            const sharedSrcLeak = await fetch(`${base}/front-shared/src/nav.ts`);
            assert.equal(sharedSrcLeak.status, 404);

            // Non-procedure clock/window routes must not exist (404).
            assert.equal((await fetch(`${base}/clubes/reloj`)).status, 404);
            assert.equal((await fetch(`${base}/jugadores/ventana`)).status, 404);

            const loginRes = await fetch(`${base}/api/auth/login`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({usuario: 'admin_clubes_front', contrasena: 'padel_admin_password_2026'}),
            });
            assert.equal(loginRes.status, 200);
            const {token} = await loginRes.json();

            assert.equal((await fetch(`${base}/clubes/reloj`, {
                headers: {Authorization: `Bearer ${token}`},
            })).status, 404);
            assert.equal((await fetch(`${base}/jugadores/ventana`, {
                headers: {Authorization: `Bearer ${token}`},
            })).status, 404);

            const ventanaRes = await fetch(`${base}/api/procedimientos/ventana_de_reserva`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({}),
            });
            assert.equal(ventanaRes.status, 200);
            const ventana = await ventanaRes.json();
            assert.match(ventana.desde, /^\d{4}-\d{2}-\d{2}$/);
            assert.match(ventana.hasta, /^\d{4}-\d{2}-\d{2}$/);
        } finally {
            await started.close();
        }
    });
});
