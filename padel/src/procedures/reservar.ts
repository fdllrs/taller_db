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
    insertReservaWithBlocks,
    type ReservaClave,
} from './reserva-helpers.js';

export type {ReservaClave};

export const reservarParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
    bloques: {type: 'posInteger', nullable: false},
    a_nombre_de: {type: 'text', nullable: true},
});

export const reservarProcedure = defineProcedure({
    name: 'reservar',
    params: reservarParams,
    async handler({pool, user, params}): Promise<ReservaClave> {
        const aNombreDe = params.a_nombre_de?.trim() || null;

        return withTransaction(pool, async client => {
            const checkResult = await client.query<{
                readonly fuera_de_ventana: boolean;
                readonly es_hoy: boolean;
                readonly hora_actual: string;
                readonly dia_semana: number;
            }>(
                `SELECT ($3::date < localtimestamp::date OR $3::date > (localtimestamp::date + 14)) AS fuera_de_ventana,
                        ($3::date = localtimestamp::date) AS es_hoy,
                        to_char(localtimestamp, 'HH24:MI') AS hora_actual,
                        EXTRACT(ISODOW FROM $3::date)::int AS dia_semana
                 FROM ssot.canchas ch
                 WHERE ch.club = $1 AND ch.cancha = $2`,
                [params.club, params.cancha, params.fecha],
            );
            const info = checkResult.rows[0];
            if (!info) {
                throw procedureError(404, 'cancha_inexistente', 'No existe esa Cancha en ese Club.');
            }

            const startIdx = timeToBlockIndex(params.hora_inicio);
            const endIdx = startIdx + params.bloques;
            await assertReservaScheduleValid(client, {
                club: params.club,
                diaSemana: info.dia_semana,
                startIdx,
                endIdx,
                fueraDeVentana: info.fuera_de_ventana,
                yaEmpezo: info.es_hoy && params.hora_inicio <= info.hora_actual,
                yaEmpezoMessage: 'Ese Bloque ya empezó.',
            });

            return insertReservaWithBlocks(client, {
                club: params.club,
                cancha: params.cancha,
                fecha: params.fecha,
                horaInicio: params.hora_inicio,
                startIdx,
                endIdx,
                titular: user.usuario,
                aNombreDe,
            });
        });
    },
});
