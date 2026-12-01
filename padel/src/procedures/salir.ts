import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, procedureError, withTransaction} from './framework.js';

export const salirParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
});

export const salirProcedure = defineProcedure({
    name: 'salir',
    params: salirParams,
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const key = [params.club, params.cancha, params.fecha, params.hora_inicio];

        return withTransaction(pool, async client => {
            const found = await client.query<{
                readonly titular: string;
                readonly ya_empezo: boolean;
                readonly esta_anotado: boolean;
            }>(
                `SELECT r.titular,
                        (p.fecha < localtimestamp::date
                         OR (p.fecha = localtimestamp::date AND p.hora_inicio <= localtimestamp::time)) AS ya_empezo,
                        EXISTS (
                            SELECT 1
                            FROM ssot.partida_jugadores pj
                            WHERE pj.club = p.club
                              AND pj.cancha = p.cancha
                              AND pj.fecha = p.fecha
                              AND pj.hora_inicio = p.hora_inicio
                              AND pj.usuario = $5
                        ) AS esta_anotado
                 FROM ssot.partidas p
                 INNER JOIN ssot.reservas r
                   ON r.club = p.club
                  AND r.cancha = p.cancha
                  AND r.fecha = p.fecha
                  AND r.hora_inicio = p.hora_inicio
                 WHERE p.club = $1 AND p.cancha = $2 AND p.fecha = $3 AND p.hora_inicio = $4
                 FOR UPDATE OF p`,
                [...key, user.usuario],
            );
            const row = found.rows[0];
            if (!row) {
                throw procedureError(404, 'partida_inexistente', 'No existe esa Partida.');
            }
            if (row.ya_empezo) {
                throw procedureError(409, 'ya_empezo', 'No podés salir de una Partida que ya empezó.');
            }
            if (row.titular === user.usuario) {
                throw procedureError(
                    409,
                    'es_el_creador',
                    'Sos el creador de la Partida; si no vas a jugar, cancelá la Reserva.',
                );
            }
            if (!row.esta_anotado) {
                throw procedureError(409, 'no_anotado', 'No estás anotado en esa Partida.');
            }

            await client.query(
                `DELETE FROM ssot.partida_jugadores
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4 AND usuario = $5`,
                [...key, user.usuario],
            );

            return {};
        });
    },
});
