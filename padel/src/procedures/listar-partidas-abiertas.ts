import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure} from './framework.js';

export type PartidaAbierta = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly jugadores: readonly string[];
};

export const listarPartidasAbiertasParams = defineRecord(padelContext, {
    provincia: {type: 'text', nullable: false},
    localidad: {type: 'text', nullable: false},
    fecha: {type: 'fecha', nullable: true},
});

export const listarPartidasAbiertasProcedure = defineProcedure({
    name: 'listar_partidas_abiertas',
    params: listarPartidasAbiertasParams,
    async handler({db, params}): Promise<readonly PartidaAbierta[]> {
        const {rows} = await db.query<PartidaAbierta>(
            `SELECT p.club,
                    p.cancha,
                    p.fecha,
                    p.hora_inicio,
                    (
                        SELECT COUNT(*)::int
                        FROM ssot.bloques_reservados b
                        WHERE b.club = p.club
                          AND b.cancha = p.cancha
                          AND b.fecha = p.fecha
                          AND b.hora_inicio = p.hora_inicio
                    ) AS bloques,
                    c.nombre AS nombre_club,
                    ch.nombre AS nombre_cancha,
                    ARRAY(
                        SELECT pj.usuario
                        FROM ssot.partida_jugadores pj
                        WHERE pj.club = p.club
                          AND pj.cancha = p.cancha
                          AND pj.fecha = p.fecha
                          AND pj.hora_inicio = p.hora_inicio
                        ORDER BY pj.orden
                    ) AS jugadores
             FROM ssot.partidas p
             INNER JOIN ssot.canchas ch ON ch.club = p.club AND ch.cancha = p.cancha
             INNER JOIN ssot.clubes c ON c.club = p.club
             WHERE c.provincia = $1
               AND c.localidad = $2
               AND ($3::date IS NULL OR p.fecha = $3::date)
               AND (p.fecha > localtimestamp::date
                    OR (p.fecha = localtimestamp::date AND p.hora_inicio > localtimestamp::time))
               AND (
                   SELECT COUNT(*)
                   FROM ssot.partida_jugadores pj
                   WHERE pj.club = p.club
                     AND pj.cancha = p.cancha
                     AND pj.fecha = p.fecha
                     AND pj.hora_inicio = p.hora_inicio
               ) < 4
             ORDER BY p.fecha, p.hora_inicio, c.nombre, ch.cancha`,
            [params.provincia, params.localidad, params.fecha ?? null],
        );
        return rows;
    },
});
