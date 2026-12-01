import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    blockIndexToTime,
    defineProcedure,
    procedureError,
    timeToBlockIndex,
} from './framework.js';

export type AgendaHorario = {
    readonly apertura: string;
    readonly cierre: string;
};

export type AgendaCancha = {
    readonly cancha: number;
    readonly nombre: string;
};

export type AgendaPartida = {
    readonly anotados: number;
};

export type AgendaReserva = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly hora_fin: string;
    readonly titular: string;
    readonly a_nombre_de: string | null;
    readonly partida: AgendaPartida | null;
};

export type AgendaResult = {
    readonly horario: AgendaHorario | null;
    readonly canchas: readonly AgendaCancha[];
    readonly reservas: readonly AgendaReserva[];
};

export const agendaParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    fecha: {type: 'fecha', nullable: false},
});

export const agendaProcedure = defineProcedure({
    name: 'agenda',
    params: agendaParams,
    async handler({db, user, params}): Promise<AgendaResult> {
        const authResult = await db.query<{readonly dia_semana: number}>(
            `SELECT EXTRACT(ISODOW FROM $3::date)::int AS dia_semana
             FROM ssot.encargados_club e
             WHERE e.club = $1 AND e.usuario = $2`,
            [params.club, user.usuario, params.fecha],
        );
        const authRow = authResult.rows[0];
        if (!authRow) {
            throw procedureError(403, 'no_autorizado', 'No sos Encargado de ese Club.');
        }

        const horarioResult = await db.query<AgendaHorario>(
            `SELECT apertura, cierre
             FROM ssot.horarios
             WHERE club = $1 AND dia_semana = $2`,
            [params.club, authRow.dia_semana],
        );
        const horarioRow = horarioResult.rows[0];
        const horario: AgendaHorario | null = horarioRow
            ? {apertura: horarioRow.apertura, cierre: horarioRow.cierre}
            : null;

        const canchasResult = await db.query<AgendaCancha>(
            `SELECT cancha, nombre
             FROM ssot.canchas
             WHERE club = $1
             ORDER BY cancha`,
            [params.club],
        );

        const reservasResult = await db.query<{
            readonly club: string;
            readonly cancha: number;
            readonly fecha: string;
            readonly hora_inicio: string;
            readonly titular: string;
            readonly a_nombre_de: string | null;
            readonly bloques: number;
            readonly tiene_partida: boolean;
            readonly anotados: number;
        }>(
            `SELECT r.club,
                    r.cancha,
                    r.fecha,
                    r.hora_inicio,
                    r.titular,
                    r.a_nombre_de,
                    (
                        SELECT COUNT(*)::int
                        FROM ssot.bloques_reservados b
                        WHERE b.club = r.club
                          AND b.cancha = r.cancha
                          AND b.fecha = r.fecha
                          AND b.hora_inicio = r.hora_inicio
                    ) AS bloques,
                    (p.club IS NOT NULL) AS tiene_partida,
                    (
                        SELECT COUNT(*)::int
                        FROM ssot.partida_jugadores pj
                        WHERE pj.club = r.club
                          AND pj.cancha = r.cancha
                          AND pj.fecha = r.fecha
                          AND pj.hora_inicio = r.hora_inicio
                    ) AS anotados
             FROM ssot.reservas r
             LEFT JOIN ssot.partidas p
               ON p.club = r.club
              AND p.cancha = r.cancha
              AND p.fecha = r.fecha
              AND p.hora_inicio = r.hora_inicio
             WHERE r.club = $1 AND r.fecha = $2
             ORDER BY r.hora_inicio, r.cancha`,
            [params.club, params.fecha],
        );

        return {
            horario,
            canchas: canchasResult.rows.map(c => ({cancha: c.cancha, nombre: c.nombre})),
            reservas: reservasResult.rows.map(row => ({
                club: row.club,
                cancha: row.cancha,
                fecha: row.fecha,
                hora_inicio: row.hora_inicio,
                hora_fin: blockIndexToTime(timeToBlockIndex(row.hora_inicio) + row.bloques),
                titular: row.titular,
                a_nombre_de: row.a_nombre_de,
                partida: row.tiene_partida ? {anotados: row.anotados} : null,
            })),
        };
    },
});
