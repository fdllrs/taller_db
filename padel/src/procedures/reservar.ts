import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    blockIndexToTime,
    defineProcedure,
    procedureError,
    timeToBlockIndex,
    withTransaction,
} from './framework.js';

export type ReservaClave = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
};

export const reservarParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', nullable: false},
    bloques: {type: 'posInteger', nullable: false},
    a_nombre_de: {type: 'text', nullable: true},
});

function isPgUniqueViolation(error: unknown): boolean {
    return error instanceof Error && 'code' in error && String(error.code) === '23505';
}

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
            if (params.bloques < 2) {
                throw procedureError(
                    409,
                    'duracion_minima',
                    'La Reserva debe durar al menos 2 Bloques (1 hora).',
                );
            }
            if (info.fuera_de_ventana) {
                throw procedureError(
                    409,
                    'fuera_de_ventana',
                    'La fecha debe estar entre hoy y dentro de 14 días.',
                );
            }
            if (info.es_hoy && params.hora_inicio <= info.hora_actual) {
                throw procedureError(409, 'ya_empezo', 'Ese Bloque ya empezó.');
            }

            const horarioResult = await client.query<{
                readonly apertura: string;
                readonly cierre: string;
            }>(
                `SELECT apertura, cierre
                 FROM ssot.horarios
                 WHERE club = $1 AND dia_semana = $2`,
                [params.club, info.dia_semana],
            );
            const horario = horarioResult.rows[0];
            if (!horario) {
                throw procedureError(409, 'fuera_de_horario', 'El Club está cerrado ese día.');
            }

            const startIdx = timeToBlockIndex(params.hora_inicio);
            const endIdx = startIdx + params.bloques;
            if (startIdx < timeToBlockIndex(horario.apertura) || endIdx > timeToBlockIndex(horario.cierre)) {
                throw procedureError(
                    409,
                    'fuera_de_horario',
                    'El horario elegido queda fuera del Horario del Club.',
                );
            }

            const blockHours: string[] = [];
            for (let idx = startIdx; idx < endIdx; idx++) {
                blockHours.push(blockIndexToTime(idx));
            }

            try {
                await client.query(
                    `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                     VALUES ($1, $2, $3, $4, $5, $6)`,
                    [params.club, params.cancha, params.fecha, params.hora_inicio, user.usuario, aNombreDe],
                );
                await client.query(
                    `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                     SELECT $1, $2, $3, unnest($4::time[]), $5`,
                    [params.club, params.cancha, params.fecha, blockHours, params.hora_inicio],
                );
            } catch (error) {
                if (isPgUniqueViolation(error)) {
                    throw procedureError(409, 'horario_ocupado', 'Ese horario ya está ocupado.');
                }
                throw error;
            }

            return {
                club: params.club,
                cancha: params.cancha,
                fecha: params.fecha,
                hora_inicio: params.hora_inicio,
            };
        });
    },
});
