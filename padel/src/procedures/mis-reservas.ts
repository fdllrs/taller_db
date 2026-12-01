import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure} from './framework.js';

export type MisReservasPartida = {
    readonly jugadores: readonly string[];
};

export type ReservaPropia = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly partida: MisReservasPartida | null;
};

export type PartidaUnida = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly creador: string;
    readonly jugadores: readonly string[];
};

export type MisReservasResult = {
    readonly propias: readonly ReservaPropia[];
    readonly unidas: readonly PartidaUnida[];
};

export const misReservasParams = defineRecord(padelContext, {});

function reservationKey(club: string, cancha: number, fecha: string, horaInicio: string): string {
    return `${club}\u0000${cancha}\u0000${fecha}\u0000${horaInicio}`;
}

export const misReservasProcedure = defineProcedure({
    name: 'mis_reservas',
    params: misReservasParams,
    async handler({db, user}): Promise<MisReservasResult> {
        const propiasResult = await db.query<{
            readonly club: string;
            readonly cancha: number;
            readonly fecha: string;
            readonly hora_inicio: string;
            readonly bloques: number;
            readonly nombre_club: string;
            readonly nombre_cancha: string;
            readonly tiene_partida: boolean;
        }>(
            `SELECT r.club,
                    r.cancha,
                    r.fecha,
                    r.hora_inicio,
                    (
                        SELECT COUNT(*)::int
                        FROM ssot.bloques_reservados b
                        WHERE b.club = r.club
                          AND b.cancha = r.cancha
                          AND b.fecha = r.fecha
                          AND b.hora_inicio = r.hora_inicio
                    ) AS bloques,
                    c.nombre AS nombre_club,
                    ch.nombre AS nombre_cancha,
                    (p.club IS NOT NULL) AS tiene_partida
             FROM ssot.reservas r
             INNER JOIN ssot.canchas ch ON ch.club = r.club AND ch.cancha = r.cancha
             INNER JOIN ssot.clubes c ON c.club = r.club
             LEFT JOIN ssot.partidas p
               ON p.club = r.club
              AND p.cancha = r.cancha
              AND p.fecha = r.fecha
              AND p.hora_inicio = r.hora_inicio
             WHERE r.titular = $1
               AND r.fecha >= localtimestamp::date
             ORDER BY r.fecha, r.hora_inicio, r.club, r.cancha`,
            [user.usuario],
        );

        const unidasResult = await db.query<{
            readonly club: string;
            readonly cancha: number;
            readonly fecha: string;
            readonly hora_inicio: string;
            readonly bloques: number;
            readonly nombre_club: string;
            readonly nombre_cancha: string;
            readonly creador: string;
        }>(
            `SELECT r.club,
                    r.cancha,
                    r.fecha,
                    r.hora_inicio,
                    (
                        SELECT COUNT(*)::int
                        FROM ssot.bloques_reservados b
                        WHERE b.club = r.club
                          AND b.cancha = r.cancha
                          AND b.fecha = r.fecha
                          AND b.hora_inicio = r.hora_inicio
                    ) AS bloques,
                    c.nombre AS nombre_club,
                    ch.nombre AS nombre_cancha,
                    r.titular AS creador
             FROM ssot.partida_jugadores me
             INNER JOIN ssot.reservas r
               ON r.club = me.club
              AND r.cancha = me.cancha
              AND r.fecha = me.fecha
              AND r.hora_inicio = me.hora_inicio
             INNER JOIN ssot.canchas ch ON ch.club = r.club AND ch.cancha = r.cancha
             INNER JOIN ssot.clubes c ON c.club = r.club
             WHERE me.usuario = $1
               AND r.titular <> $1
               AND r.fecha >= localtimestamp::date
             ORDER BY r.fecha, r.hora_inicio, r.club, r.cancha`,
            [user.usuario],
        );

        if (propiasResult.rows.length === 0 && unidasResult.rows.length === 0) {
            return {propias: [], unidas: []};
        }

        const jugadoresByKey = new Map<string, string[]>();
        for (const row of propiasResult.rows) {
            if (row.tiene_partida) {
                jugadoresByKey.set(reservationKey(row.club, row.cancha, row.fecha, row.hora_inicio), []);
            }
        }
        for (const row of unidasResult.rows) {
            jugadoresByKey.set(reservationKey(row.club, row.cancha, row.fecha, row.hora_inicio), []);
        }

        const jugadoresResult = await db.query<{
            readonly club: string;
            readonly cancha: number;
            readonly fecha: string;
            readonly hora_inicio: string;
            readonly usuario: string;
        }>(
            `SELECT pj.club, pj.cancha, pj.fecha, pj.hora_inicio, pj.usuario
             FROM ssot.partida_jugadores pj
             INNER JOIN ssot.reservas r
               ON r.club = pj.club
              AND r.cancha = pj.cancha
              AND r.fecha = pj.fecha
              AND r.hora_inicio = pj.hora_inicio
             WHERE r.fecha >= localtimestamp::date
               AND (
                   r.titular = $1
                   OR EXISTS (
                       SELECT 1
                       FROM ssot.partida_jugadores me
                       WHERE me.club = pj.club
                         AND me.cancha = pj.cancha
                         AND me.fecha = pj.fecha
                         AND me.hora_inicio = pj.hora_inicio
                         AND me.usuario = $1
                   )
               )
             ORDER BY pj.club, pj.cancha, pj.fecha, pj.hora_inicio, pj.orden`,
            [user.usuario],
        );
        for (const row of jugadoresResult.rows) {
            jugadoresByKey
                .get(reservationKey(row.club, row.cancha, row.fecha, row.hora_inicio))!
                .push(row.usuario);
        }

        return {
            propias: propiasResult.rows.map(row => ({
                club: row.club,
                cancha: row.cancha,
                fecha: row.fecha,
                hora_inicio: row.hora_inicio,
                bloques: row.bloques,
                nombre_club: row.nombre_club,
                nombre_cancha: row.nombre_cancha,
                partida: row.tiene_partida
                    ? {jugadores: jugadoresByKey.get(reservationKey(row.club, row.cancha, row.fecha, row.hora_inicio))!}
                    : null,
            })),
            unidas: unidasResult.rows.map(row => ({
                club: row.club,
                cancha: row.cancha,
                fecha: row.fecha,
                hora_inicio: row.hora_inicio,
                bloques: row.bloques,
                nombre_club: row.nombre_club,
                nombre_cancha: row.nombre_cancha,
                creador: row.creador,
                jugadores: jugadoresByKey.get(reservationKey(row.club, row.cancha, row.fecha, row.hora_inicio))!,
            })),
        };
    },
});
