import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, procedureError, withTransaction} from './framework.js';

export const abrirPartidaParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
});

export const abrirPartidaProcedure = defineProcedure({
    name: 'abrir_partida',
    params: abrirPartidaParams,
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const key = [params.club, params.cancha, params.fecha, params.hora_inicio];

        return withTransaction(pool, async client => {
            const found = await client.query<{
                readonly titular: string;
                readonly ya_empezo: boolean;
                readonly ya_tiene_partida: boolean;
            }>(
                `SELECT r.titular,
                        (r.fecha < localtimestamp::date
                         OR (r.fecha = localtimestamp::date AND r.hora_inicio <= localtimestamp::time)) AS ya_empezo,
                        EXISTS (
                            SELECT 1
                            FROM ssot.partidas p
                            WHERE p.club = r.club
                              AND p.cancha = r.cancha
                              AND p.fecha = r.fecha
                              AND p.hora_inicio = r.hora_inicio
                        ) AS ya_tiene_partida
                 FROM ssot.reservas r
                 WHERE r.club = $1 AND r.cancha = $2 AND r.fecha = $3 AND r.hora_inicio = $4
                 FOR UPDATE`,
                key,
            );
            const row = found.rows[0];
            if (!row) {
                throw procedureError(404, 'reserva_inexistente', 'No existe esa Reserva.');
            }
            if (row.titular !== user.usuario) {
                throw procedureError(
                    403,
                    'no_es_titular',
                    'Solo el titular de la Reserva puede abrir una Partida.',
                );
            }
            if (row.ya_empezo) {
                throw procedureError(
                    409,
                    'ya_empezo',
                    'No se puede abrir una Partida para una Reserva que ya empezó.',
                );
            }
            if (row.ya_tiene_partida) {
                throw procedureError(
                    409,
                    'ya_tiene_partida',
                    'Esa Reserva ya tiene una Partida abierta.',
                );
            }

            await client.query(
                `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                 VALUES ($1, $2, $3, $4)`,
                key,
            );
            await client.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ($1, $2, $3, $4, $5, 1)`,
                [...key, user.usuario],
            );

            return {};
        });
    },
});
