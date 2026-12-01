import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    defineProcedure,
    procedureError,
    timeToBlockIndex,
    withTransaction,
} from './framework.js';
import {
    assertReservaScheduleValid,
    deleteReservaCascade,
    insertReservaWithBlocks,
    type ReservaClave,
} from './reserva-helpers.js';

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
        const oldKey = [params.club, params.cancha, params.fecha, params.hora_inicio] as const;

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
            await assertReservaScheduleValid(client, {
                club: params.club,
                diaSemana: row.dia_semana,
                startIdx: newStartIdx,
                endIdx: newEndIdx,
                fueraDeVentana: row.fuera_de_ventana,
                yaEmpezo: row.ya_empezo,
                yaEmpezoMessage: 'No se puede mover una Reserva que ya empezó ni a un horario que ya empezó.',
            });

            const partidaResult = await client.query<{readonly existe: number}>(
                `SELECT 1 AS existe
                 FROM ssot.partidas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4
                 FOR UPDATE`,
                [...oldKey],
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
                [...oldKey],
            );

            await deleteReservaCascade(client, oldKey);

            const newKey = await insertReservaWithBlocks(client, {
                club: params.club,
                cancha: params.cancha,
                fecha: params.fecha,
                horaInicio: params.nuevo_inicio,
                startIdx: newStartIdx,
                endIdx: newEndIdx,
                titular: row.titular,
                aNombreDe: row.a_nombre_de,
            });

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

            return newKey;
        });
    },
});
