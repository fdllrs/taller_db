import type {PoolClient} from 'pg';
import {
    blockIndexToTime,
    isPgUniqueViolation,
    procedureError,
    timeToBlockIndex,
} from './framework.js';

export type ReservaClave = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
};

export async function assertReservaScheduleValid(
    client: PoolClient,
    options: {
        readonly club: string;
        readonly diaSemana: number;
        readonly startIdx: number;
        readonly endIdx: number;
        readonly fueraDeVentana: boolean;
        readonly yaEmpezo: boolean;
        readonly yaEmpezoMessage: string;
    },
): Promise<void> {
    if (options.endIdx - options.startIdx < 2) {
        throw procedureError(
            409,
            'duracion_minima',
            'La Reserva debe durar al menos 2 Bloques (1 hora).',
        );
    }
    if (options.fueraDeVentana) {
        throw procedureError(
            409,
            'fuera_de_ventana',
            'La fecha debe estar entre hoy y dentro de 14 días.',
        );
    }
    if (options.yaEmpezo) {
        throw procedureError(409, 'ya_empezo', options.yaEmpezoMessage);
    }

    const horarioResult = await client.query<{
        readonly apertura: string;
        readonly cierre: string;
    }>(
        `SELECT apertura, cierre
         FROM ssot.horarios
         WHERE club = $1 AND dia_semana = $2`,
        [options.club, options.diaSemana],
    );
    const horario = horarioResult.rows[0];
    if (!horario) {
        throw procedureError(409, 'fuera_de_horario', 'El Club está cerrado ese día.');
    }
    if (
        options.startIdx < timeToBlockIndex(horario.apertura)
        || options.endIdx > timeToBlockIndex(horario.cierre)
    ) {
        throw procedureError(
            409,
            'fuera_de_horario',
            'El horario elegido queda fuera del Horario del Club.',
        );
    }
}

export async function insertReservaWithBlocks(
    client: PoolClient,
    options: {
        readonly club: string;
        readonly cancha: number;
        readonly fecha: string;
        readonly horaInicio: string;
        readonly startIdx: number;
        readonly endIdx: number;
        readonly titular: string;
        readonly aNombreDe: string | null;
    },
): Promise<ReservaClave> {
    const blockHours: string[] = [];
    for (let idx = options.startIdx; idx < options.endIdx; idx++) {
        blockHours.push(blockIndexToTime(idx));
    }

    try {
        await client.query(
            `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [
                options.club,
                options.cancha,
                options.fecha,
                options.horaInicio,
                options.titular,
                options.aNombreDe,
            ],
        );
        await client.query(
            `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
             SELECT $1, $2, $3, unnest($4::time[]), $5`,
            [options.club, options.cancha, options.fecha, blockHours, options.horaInicio],
        );
    } catch (error) {
        if (isPgUniqueViolation(error)) {
            throw procedureError(409, 'horario_ocupado', 'Ese horario ya está ocupado.');
        }
        throw error;
    }

    return {
        club: options.club,
        cancha: options.cancha,
        fecha: options.fecha,
        hora_inicio: options.horaInicio,
    };
}

export async function deleteReservaCascade(
    client: PoolClient,
    key: readonly [string, number, string, string],
): Promise<void> {
    const params = [...key];
    await client.query(
        `DELETE FROM ssot.partida_jugadores
         WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
        params,
    );
    await client.query(
        `DELETE FROM ssot.partidas
         WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
        params,
    );
    await client.query(
        `DELETE FROM ssot.bloques_reservados
         WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
        params,
    );
    await client.query(
        `DELETE FROM ssot.reservas
         WHERE club = $1 AND cancha = $2 AND fecha = $3 AND hora_inicio = $4`,
        params,
    );
}
