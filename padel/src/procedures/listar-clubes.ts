import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure} from './framework.js';

export type CanchaResumen = {
    readonly cancha: number;
    readonly nombre: string;
};

export type HorarioFila = {
    readonly dia_semana: number;
    readonly apertura: string;
    readonly cierre: string;
};

export type ClubListado = {
    readonly club: string;
    readonly nombre: string;
    readonly canchas: readonly CanchaResumen[];
    readonly horario: readonly HorarioFila[];
};

export const listarClubesParams = defineRecord(padelContext, {
    provincia: {type: 'text', nullable: false},
    localidad: {type: 'text', nullable: false},
});

export const listarClubesProcedure = defineProcedure({
    name: 'listar_clubes',
    params: listarClubesParams,
    async handler({db, params}): Promise<readonly ClubListado[]> {
        const clubsResult = await db.query<{readonly club: string; readonly nombre: string}>(
            `SELECT club, nombre
             FROM ssot.clubes
             WHERE provincia = $1 AND localidad = $2
             ORDER BY nombre, club`,
            [params.provincia, params.localidad],
        );
        if (clubsResult.rows.length === 0) return [];

        const canchasResult = await db.query<{
            readonly club: string;
            readonly cancha: number;
            readonly nombre: string;
        }>(
            `SELECT ch.club, ch.cancha, ch.nombre
             FROM ssot.canchas ch
             INNER JOIN ssot.clubes c ON c.club = ch.club
             WHERE c.provincia = $1 AND c.localidad = $2
             ORDER BY ch.club, ch.cancha`,
            [params.provincia, params.localidad],
        );

        const horariosResult = await db.query<{
            readonly club: string;
            readonly dia_semana: number;
            readonly apertura: string;
            readonly cierre: string;
        }>(
            `SELECT h.club, h.dia_semana, h.apertura, h.cierre
             FROM ssot.horarios h
             INNER JOIN ssot.clubes c ON c.club = h.club
             WHERE c.provincia = $1 AND c.localidad = $2
             ORDER BY h.club, h.dia_semana`,
            [params.provincia, params.localidad],
        );

        const canchasByClub = new Map<string, CanchaResumen[]>(
            clubsResult.rows.map(c => [c.club, []]),
        );
        for (const row of canchasResult.rows) {
            canchasByClub.get(row.club)!.push({cancha: row.cancha, nombre: row.nombre});
        }

        const horariosByClub = new Map<string, HorarioFila[]>(
            clubsResult.rows.map(c => [c.club, []]),
        );
        for (const row of horariosResult.rows) {
            horariosByClub.get(row.club)!.push({
                dia_semana: row.dia_semana,
                apertura: row.apertura,
                cierre: row.cierre,
            });
        }

        return clubsResult.rows.map(club => ({
            club: club.club,
            nombre: club.nombre,
            canchas: canchasByClub.get(club.club)!,
            horario: horariosByClub.get(club.club)!,
        }));
    },
});
