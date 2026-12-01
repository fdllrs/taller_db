import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, procedureError, withTransaction} from './framework.js';

export const unirseParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
});

export const unirseProcedure = defineProcedure({
    name: 'unirse',
    params: unirseParams,
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const key = [params.club, params.cancha, params.fecha, params.hora_inicio];

        return withTransaction(pool, async client => {
            const found = await client.query<{
                readonly ya_empezo: boolean;
                readonly cantidad: number;
                readonly max_orden: number;
                readonly ya_anotado: boolean;
            }>(
                `SELECT (p.fecha < localtimestamp::date
                         OR (p.fecha = localtimestamp::date AND p.hora_inicio <= localtimestamp::time)) AS ya_empezo,
                        (
                            SELECT COUNT(*)::int
                            FROM ssot.partida_jugadores pj
                            WHERE pj.club = p.club
                              AND pj.cancha = p.cancha
                              AND pj.fecha = p.fecha
                              AND pj.hora_inicio = p.hora_inicio
                        ) AS cantidad,
                        COALESCE((
                            SELECT MAX(pj.orden)::int
                            FROM ssot.partida_jugadores pj
                            WHERE pj.club = p.club
                              AND pj.cancha = p.cancha
                              AND pj.fecha = p.fecha
                              AND pj.hora_inicio = p.hora_inicio
                        ), 0) AS max_orden,
                        EXISTS (
                            SELECT 1
                            FROM ssot.partida_jugadores pj
                            WHERE pj.club = p.club
                              AND pj.cancha = p.cancha
                              AND pj.fecha = p.fecha
                              AND pj.hora_inicio = p.hora_inicio
                              AND pj.usuario = $5
                        ) AS ya_anotado
                 FROM ssot.partidas p
                 WHERE p.club = $1 AND p.cancha = $2 AND p.fecha = $3 AND p.hora_inicio = $4
                 FOR UPDATE`,
                [...key, user.usuario],
            );
            const row = found.rows[0];
            if (!row) {
                throw procedureError(404, 'partida_inexistente', 'No existe esa Partida.');
            }
            if (row.ya_empezo) {
                throw procedureError(409, 'ya_empezo', 'Esa Partida ya empezó.');
            }
            if (row.ya_anotado) {
                throw procedureError(409, 'ya_anotado', 'Ya estás anotado en esa Partida.');
            }
            if (row.cantidad >= 4) {
                throw procedureError(409, 'partida_llena', 'Esa Partida ya tiene 4 Jugadores.');
            }

            await client.query(
                `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [...key, user.usuario, row.max_orden + 1],
            );

            return {};
        });
    },
});
