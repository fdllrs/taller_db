import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    blockIndexToTime,
    defineProcedure,
    isPgUniqueViolation,
    procedureError,
    timeToBlockIndex,
    withTransaction,
} from './framework.js';
import type {ReservaClave} from './reservar.js';

export const cambiarHorarioReservaParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
    nuevo_inicio: {type: 'hora_bloque', nullable: false},
    nuevo_fin: {type: 'hora_bloque', nullable: false},
});

export const cambiarHorarioReservaProcedure = defineProcedure({
    name: 'cambiar_horario_reserva',
    params: cambiarHorarioReservaParams,
    async handler({pool, user, params}): Promise<ReservaClave> {
        const oldKey = [params.club, params.cancha, params.fecha, params.hora_inicio];

        return withTransaction(pool, async client => {
            const found = await client.query<{
                readonly titular: string;
                readonly a_nombre_de: string | null;
                readonly fuera_de_ventana: boolean;
                readonly ya_empezo: boolean;
                readonly dia_semana: number;
                readonly es_encargado: boolean;
            }>(
                `SELECT r.titular,
                        r.a_nombre_de,
                        (r.fecha < localtimestamp::date OR r.fecha > (localtimestamp::date + 14)) AS fuera_de_ventana,
                        (r.fecha = localtimestamp::date
                         AND (r.hora_inicio <= localtimestamp::time
                              OR $6::time <= localtimestamp::time)) AS ya_empezo,
                        EXTRACT(ISODOW FROM r.fecha)::int AS dia_semana,
                        EXISTS (
                            SELECT 1
                            FROM ssot.encargados_club e
                            WHERE e.club = r.club AND e.usuario = $5
                        ) AS es_encargado
                 FROM ssot.reservas r
                 WHERE r.club = $1 AND r.cancha = $2 AND r.fecha = $3 AND r.hora_inicio = $4
                 FOR UPDATE`,
                [...oldKey, user.usuario, params.nuevo_inicio],
            );
            const row = found.rows[0];
            if (!row) {
                throw procedureError(404, 'reserva_inexistente', 'No existe esa Reserva.');
            }
            if (!row.es_encargado) {
                throw procedureError(
                    403,
                    'no_autorizado',
                    'Solo un Encargado del Club puede cambiar el horario de una Reserva.',
                );
            }

            const newStartIdx = timeToBlockIndex(params.nuevo_inicio);
            const newEndIdx = timeToBlockIndex(params.nuevo_fin);
            if (newEndIdx - newStartIdx < 2) {
                throw procedureError(
                    409,
                    'duracion_minima',
                    'La Reserva debe durar al menos 2 Bloques (1 hora).',
                );
            }
            if (row.fuera_de_ventana) {
                throw procedureError(
                    409,
                    'fuera_de_ventana',
                    'La fecha debe estar entre hoy y dentro de 14 días.',
                );
            }
            if (row.ya_empezo) {
                throw procedureError(
                    409,
                    'ya_empezo',
                    'No se puede mover una Reserva que ya empezó ni a un horario que ya empezó.',
                );
            }

            const horarioResult = await client.query<{
                readonly apertura: string;
                readonly cierre: string;
            }>(
                `SELECT apertura, cierre
                 FROM ssot.horarios
                 WHERE club = $1 AND dia_semana = $2`,
                [params.club, row.dia_semana],
            );
            const horario = horarioResult.rows[0];
            if (!horario) {
                throw procedureError(409, 'fuera_de_horario', 'El Club está cerrado ese día.');
            }
            if (newStartIdx < timeToBlockIndex(horario.apertura) || newEndIdx > timeToBlockIndex(horario.cierre)) {
                throw procedureError(
                    409,
                    'fuera_de_horario',
                    'El horario elegido queda fuera del Horario del Club.',
                );
            }

            const partidaResult = await client.query<{readonly existe: number}>(
                `SELECT 1 AS existe
                 FROM ssot.partidas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4
                 FOR UPDATE`,
                oldKey,
            );
            const hasPartida = partidaResult.rows.length > 0;
            const jugadoresResult = await client.query<{
                readonly usuario: string;
                readonly orden: number;
            }>(
                `SELECT usuario, orden
                 FROM ssot.partida_jugadores
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4
                 ORDER BY orden`,
                oldKey,
            );

            await client.query(
                `DELETE FROM ssot.partida_jugadores
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                oldKey,
            );
            await client.query(
                `DELETE FROM ssot.partidas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                oldKey,
            );
            await client.query(
                `DELETE FROM ssot.bloques_reservados
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                oldKey,
            );
            await client.query(
                `DELETE FROM ssot.reservas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                oldKey,
            );

            const blockHours: string[] = [];
            for (let idx = newStartIdx; idx < newEndIdx; idx++) {
                blockHours.push(blockIndexToTime(idx));
            }

            try {
                await client.query(
                    `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                     VALUES ($1, $2, $3, $4, $5, $6)`,
                    [params.club, params.cancha, params.fecha, params.nuevo_inicio, row.titular, row.a_nombre_de],
                );
                await client.query(
                    `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                     SELECT $1, $2, $3, unnest($4::time[]), $5`,
                    [params.club, params.cancha, params.fecha, blockHours, params.nuevo_inicio],
                );
            } catch (error) {
                if (isPgUniqueViolation(error)) {
                    throw procedureError(409, 'horario_ocupado', 'Ese horario ya está ocupado.');
                }
                throw error;
            }

            if (hasPartida) {
                await client.query(
                    `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                     VALUES ($1, $2, $3, $4)`,
                    [params.club, params.cancha, params.fecha, params.nuevo_inicio],
                );
                await client.query(
                    `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                     SELECT $1, $2, $3, $4, u, o
                     FROM unnest($5::text[], $6::int[]) AS t(u, o)`,
                    [
                        params.club,
                        params.cancha,
                        params.fecha,
                        params.nuevo_inicio,
                        jugadoresResult.rows.map(j => j.usuario),
                        jugadoresResult.rows.map(j => j.orden),
                    ],
                );
            }

            return {
                club: params.club,
                cancha: params.cancha,
                fecha: params.fecha,
                hora_inicio: params.nuevo_inicio,
            };
        });
    },
});
