import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, procedureError} from './framework.js';

export type BloqueEstado = {
    readonly hora: string;
    readonly libre: boolean;
};

export type CanchaConBloques = {
    readonly cancha: number;
    readonly nombre: string;
    readonly bloques: readonly BloqueEstado[];
};

export type HorarioDia = {
    readonly apertura: string;
    readonly cierre: string;
};

export type ClubDetalle = {
    readonly club: string;
    readonly nombre: string;
    readonly horario: HorarioDia | null;
    readonly canchas: readonly CanchaConBloques[];
};

export const verClubParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    fecha: {type: 'fecha', nullable: false},
});

function timeToBlockIndex(hora: string): number {
    const hour = Number(hora.slice(0, 2));
    const minute = Number(hora.slice(3, 5));
    return hour * 2 + (minute === 30 ? 1 : 0);
}

function blockIndexToTime(index: number): string {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? '00' : '30';
    return `${String(hour).padStart(2, '0')}:${minute}`;
}

export const verClubProcedure = defineProcedure({
    name: 'ver_club',
    params: verClubParams,
    async handler({db, params}): Promise<ClubDetalle> {
        const clubResult = await db.query<{
            readonly club: string;
            readonly nombre: string;
            readonly fuera_de_ventana: boolean;
            readonly es_hoy: boolean;
            readonly hora_actual: string;
            readonly dia_semana: number;
        }>(
            `SELECT c.club,
                    c.nombre,
                    ($2::date < localtimestamp::date OR $2::date > (localtimestamp::date + 14)) AS fuera_de_ventana,
                    ($2::date = localtimestamp::date) AS es_hoy,
                    to_char(localtimestamp, 'HH24:MI') AS hora_actual,
                    EXTRACT(ISODOW FROM $2::date)::int AS dia_semana
             FROM ssot.clubes c
             WHERE c.club = $1`,
            [params.club, params.fecha],
        );
        const clubRow = clubResult.rows[0];
        if (!clubRow) {
            throw procedureError(404, 'club_inexistente', 'No existe ese Club.');
        }
        if (clubRow.fuera_de_ventana) {
            throw procedureError(
                409,
                'fuera_de_ventana',
                'La fecha debe estar entre hoy y dentro de 14 días.',
            );
        }

        const horarioResult = await db.query<HorarioDia>(
            `SELECT apertura, cierre
             FROM ssot.horarios
             WHERE club = $1 AND dia_semana = $2`,
            [params.club, clubRow.dia_semana],
        );
        const horario = horarioResult.rows[0] ?? null;

        const canchasResult = await db.query<{readonly cancha: number; readonly nombre: string}>(
            `SELECT cancha, nombre
             FROM ssot.canchas
             WHERE club = $1
             ORDER BY cancha`,
            [params.club],
        );

        if (horario === null) {
            return {
                club: clubRow.club,
                nombre: clubRow.nombre,
                horario: null,
                canchas: canchasResult.rows.map(c => ({
                    cancha: c.cancha,
                    nombre: c.nombre,
                    bloques: [],
                })),
            };
        }

        const reservedResult = await db.query<{readonly cancha: number; readonly hora: string}>(
            `SELECT cancha, hora
             FROM ssot.bloques_reservados
             WHERE club = $1 AND fecha = $2`,
            [params.club, params.fecha],
        );
        const reserved = new Set(reservedResult.rows.map(r => `${r.cancha}:${r.hora}`));

        const startIdx = timeToBlockIndex(horario.apertura);
        const endIdx = timeToBlockIndex(horario.cierre);
        const blockHours: string[] = [];
        for (let idx = startIdx; idx < endIdx; idx++) {
            blockHours.push(blockIndexToTime(idx));
        }

        return {
            club: clubRow.club,
            nombre: clubRow.nombre,
            horario: {apertura: horario.apertura, cierre: horario.cierre},
            canchas: canchasResult.rows.map(c => ({
                cancha: c.cancha,
                nombre: c.nombre,
                bloques: blockHours.map(hora => ({
                    hora,
                    libre: !(clubRow.es_hoy && hora <= clubRow.hora_actual)
                        && !reserved.has(`${c.cancha}:${hora}`),
                })),
            })),
        };
    },
});
