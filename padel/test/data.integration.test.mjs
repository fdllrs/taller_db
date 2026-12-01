import assert from 'node:assert/strict';
import test from 'node:test';
import {loadTabData} from 'ssot2026';
import {defaultDataDirectory, loadPadelData} from '../dist/load-data.js';
import {padelSystem} from '../dist/system.js';
import {fechaBehaviour, horaBloqueBehaviour} from '../dist/types.js';
import {withPadelDatabase} from './helpers/database.mjs';

test('loadTabData loads all padel .tab fixtures meeting spec requirements and round-trips fecha and hora_bloque in SQL', async () => {
    await withPadelDatabase(async ({pool}) => {
        const inserted = await loadTabData(padelSystem, pool, 'data');
        assert.ok(inserted > 0);

        const localidades = (await pool.query('SELECT provincia, localidad, nombre FROM ssot.localidades')).rows;
        assert.ok(localidades.length >= 2, 'Expected at least 2 localidades');

        const clubes = (await pool.query('SELECT club, nombre, provincia, localidad FROM ssot.clubes')).rows;
        assert.ok(clubes.length >= 3, 'Expected at least 3 clubes');

        const clubLocalidades = new Set(clubes.map(c => `${c.provincia}/${c.localidad}`));
        assert.ok(clubLocalidades.size >= 2, 'Expected clubs in at least 2 localidades');

        // Every club has schedule rows; at least one club is closed on Sundays (dia_semana = 7), and at least one closes at 24:00.
        const horarios = (await pool.query('SELECT club, dia_semana, apertura, cierre FROM ssot.horarios ORDER BY club, dia_semana')).rows;
        for (const club of clubes) {
            const clubHorarios = horarios.filter(h => h.club === club.club);
            assert.ok(clubHorarios.length >= 1, `Club ${club.club} must have horarios`);
        }
        const clubsWithSunday = new Set(horarios.filter(h => h.dia_semana === 7).map(h => h.club));
        assert.ok(clubes.some(c => !clubsWithSunday.has(c.club)), 'Expected at least one club closed on Sundays');
        assert.ok(horarios.some(h => h.cierre === '24:00'), 'Expected at least one horario closing at 24:00');
        for (const h of horarios) {
            assert.equal(typeof h.apertura, 'string');
            assert.equal(typeof h.cierre, 'string');
            assert.equal(horaBloqueBehaviour.check(h.apertura), true, `apertura ${h.apertura}`);
            assert.equal(horaBloqueBehaviour.check(h.cierre), true, `cierre ${h.cierre}`);
        }

        // At least 1 Administrador.
        const admins = (await pool.query('SELECT usuario FROM ssot.administradores')).rows;
        assert.ok(admins.length >= 1, 'Expected at least 1 Administrador');

        // At least 1 Encargado per Club.
        const encargados = (await pool.query('SELECT club, usuario FROM ssot.encargados_club')).rows;
        for (const club of clubes) {
            assert.ok(encargados.some(e => e.club === club.club), `Expected at least 1 Encargado for ${club.club}`);
        }

        // Several Jugadores (usuarios who are neither admin nor encargado).
        const specialUsers = new Set([...admins.map(a => a.usuario), ...encargados.map(e => e.usuario)]);
        const usuarios = (await pool.query('SELECT usuario FROM ssot.usuarios')).rows;
        const jugadores = usuarios.filter(u => !specialUsers.has(u.usuario));
        assert.ok(jugadores.length >= 4, 'Expected several Jugadores');

        // Reservas with bloques_reservados and fecha/hora_bloque round-trip as strings (never Date or HH:MM:SS).
        const reservas = (await pool.query('SELECT club, cancha, fecha, hora_inicio, titular, a_nombre_de FROM ssot.reservas')).rows;
        assert.ok(reservas.length >= 4, 'Expected multiple Reservas');
        assert.ok(reservas.some(r => r.a_nombre_de === null), 'Expected a Reserva without a_nombre_de');
        assert.ok(reservas.some(r => typeof r.a_nombre_de === 'string' && r.a_nombre_de.length > 0), 'Expected a Reserva with a_nombre_de');
        for (const r of reservas) {
            assert.equal(typeof r.fecha, 'string');
            assert.equal(fechaBehaviour.check(r.fecha), true, `fecha ${r.fecha}`);
            assert.equal(typeof r.hora_inicio, 'string');
            assert.equal(horaBloqueBehaviour.check(r.hora_inicio), true, `hora_inicio ${r.hora_inicio}`);
            const bloques = (await pool.query(
                `SELECT hora FROM ssot.bloques_reservados
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4
                 ORDER BY hora`,
                [r.club, r.cancha, r.fecha, r.hora_inicio],
            )).rows;
            assert.ok(bloques.length >= 2, 'Each Reserva must have at least 2 Bloques');
            assert.equal(bloques[0].hora, r.hora_inicio);
        }

        // Partidas with varied player occupancy (e.g. 1, 2, 3, 4 players).
        const partidaCounts = (await pool.query(
            `SELECT p.club, p.cancha, p.fecha, p.hora_inicio, count(pj.usuario)::int AS jugadores
             FROM ssot.partidas p
             LEFT JOIN ssot.partida_jugadores pj
               ON pj.club = p.club AND pj.cancha = p.cancha AND pj.fecha = p.fecha AND pj.hora_inicio = p.hora_inicio
             GROUP BY p.club, p.cancha, p.fecha, p.hora_inicio`,
        )).rows;
        const distinctCounts = new Set(partidaCounts.map(p => p.jugadores));
        assert.ok(distinctCounts.size >= 3, `Expected partidas with varied occupancy, got ${[...distinctCounts]}`);
        assert.ok(distinctCounts.has(4), 'Expected at least one full Partida (4/4)');

        // Direct SQL round-trip of fecha and hora_bloque (including 19:30 and 24:00).
        await pool.query(
            `INSERT INTO ssot.horarios (club, dia_semana, apertura, cierre) VALUES ($1, 7, '19:30', '24:00')`,
            [clubes.find(c => !clubsWithSunday.has(c.club)).club],
        );
        const sunday = (await pool.query(
            `SELECT apertura, cierre FROM ssot.horarios WHERE club = $1 AND dia_semana = 7`,
            [clubes.find(c => !clubsWithSunday.has(c.club)).club],
        )).rows[0];
        assert.deepEqual(sunday, {apertura: '19:30', cierre: '24:00'});

        await pool.query(
            `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
             VALUES ($1, 1, '2026-12-20', '19:30', $2, NULL)`,
            [clubes[0].club, jugadores[0].usuario],
        );
        const insertedReserva = (await pool.query(
            `SELECT fecha, hora_inicio FROM ssot.reservas WHERE club = $1 AND cancha = 1 AND fecha = '2026-12-20' AND hora_inicio = '19:30'`,
            [clubes[0].club],
        )).rows[0];
        assert.deepEqual(insertedReserva, {fecha: '2026-12-20', hora_inicio: '19:30'});
    });
});

test('loadPadelData with ifEmpty seeds once and skips cleanly when data is already present', async () => {
    await withPadelDatabase(async ({pool}) => {
        const first = await loadPadelData(defaultDataDirectory, {pool, ifEmpty: true});
        assert.ok(first > 0);
        const provinciasBefore = (await pool.query('SELECT count(*)::int AS total FROM ssot.provincias')).rows[0].total;

        const second = await loadPadelData(defaultDataDirectory, {pool, ifEmpty: true});
        assert.equal(second, 0);
        const provinciasAfter = (await pool.query('SELECT count(*)::int AS total FROM ssot.provincias')).rows[0].total;
        assert.equal(provinciasAfter, provinciasBefore);
    });
});
