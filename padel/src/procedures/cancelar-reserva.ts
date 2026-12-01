import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, procedureError, withTransaction} from './framework.js';

export const cancelarReservaParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
});

export const cancelarReservaProcedure = defineProcedure({
    name: 'cancelar_reserva',
    params: cancelarReservaParams,
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const key = [params.club, params.cancha, params.fecha, params.hora_inicio];

        return withTransaction(pool, async client => {
            const found = await client.query<{
                readonly titular: string;
                readonly ya_empezo: boolean;
                readonly es_encargado: boolean;
            }>(
                `SELECT r.titular,
                        (r.fecha < localtimestamp::date
                         OR (r.fecha = localtimestamp::date AND r.hora_inicio <= localtimestamp::time)) AS ya_empezo,
                        EXISTS (
                            SELECT 1
                            FROM ssot.encargados_club e
                            WHERE e.club = r.club AND e.usuario = $5
                        ) AS es_encargado
                 FROM ssot.reservas r
                 WHERE r.club = $1 AND r.cancha = $2 AND r.fecha = $3 AND r.hora_inicio = $4
                 FOR UPDATE`,
                [...key, user.usuario],
            );
            const row = found.rows[0];
            if (!row) {
                throw procedureError(404, 'reserva_inexistente', 'No existe esa Reserva.');
            }
            if (row.titular !== user.usuario && !row.es_encargado) {
                throw procedureError(
                    403,
                    'no_autorizado',
                    'Solo el titular o un Encargado del Club puede cancelar esta Reserva.',
                );
            }
            if (row.ya_empezo) {
                throw procedureError(409, 'ya_empezo', 'No se puede cancelar una Reserva que ya empezó.');
            }

            await client.query(
                `DELETE FROM ssot.partida_jugadores
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                key,
            );
            await client.query(
                `DELETE FROM ssot.partidas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                key,
            );
            await client.query(
                `DELETE FROM ssot.bloques_reservados
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                key,
            );
            await client.query(
                `DELETE FROM ssot.reservas
                 WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
                key,
            );

            return {};
        });
    },
});
