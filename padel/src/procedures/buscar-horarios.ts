import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    blockIndexToTime,
    defineProcedure,
    procedureError,
    timeToBlockIndex,
} from './framework.js';

export type OpcionHorario = {
    readonly club: string;
    readonly nombre_club: string;
    readonly cancha: number;
    readonly nombre_cancha: string;
};

export type HorarioDisponible = {
    readonly hora: string;
    readonly opciones: readonly OpcionHorario[];
};

export const buscarHorariosParams = defineRecord(padelContext, {
    provincia: {type: 'text', nullable: false},
    localidad: {type: 'text', nullable: false},
    fecha: {type: 'fecha', nullable: false},
    hora_desde: {type: 'hora_bloque', nullable: true},
    hora_hasta: {type: 'hora_bloque', nullable: true},
    bloques: {type: 'posInteger', nullable: true},
});

function hasReservedBlock(reserved: ReadonlySet<number>, startIdx: number, bloques: number): boolean {
    for (let offset = 0; offset < bloques; offset++) {
        if (reserved.has(startIdx + offset)) return true;
    }
    return false;
}

export const buscarHorariosProcedure = defineProcedure({
    name: 'buscar_horarios',
    params: buscarHorariosParams,
    async handler({db, params}): Promise<readonly HorarioDisponible[]> {
        const bloques = params.bloques ?? 2;
        if (bloques < 2) {
            throw procedureError(
                409,
                'duracion_minima',
                'La Reserva debe durar al menos 2 Bloques (1 hora).',
            );
        }

        const clockResult = await db.query<{
            readonly fuera_de_ventana: boolean;
            readonly es_hoy: boolean;
            readonly hora_actual: string;
            readonly dia_semana: number;
        }>(
            `SELECT ($1::date < localtimestamp::date OR $1::date > (localtimestamp::date + 14)) AS fuera_de_ventana,
                    ($1::date = localtimestamp::date) AS es_hoy,
                    to_char(localtimestamp, 'HH24:MI') AS hora_actual,
                    EXTRACT(ISODOW FROM $1::date)::int AS dia_semana`,
            [params.fecha],
        );
        const clock = clockResult.rows[0]!;
        if (clock.fuera_de_ventana) {
            throw procedureError(
                409,
                'fuera_de_ventana',
                'La fecha debe estar entre hoy y dentro de 14 días.',
            );
        }

        const clubsResult = await db.query<{
            readonly club: string;
            readonly nombre: string;
            readonly apertura: string;
            readonly cierre: string;
        }>(
            `SELECT c.club, c.nombre, h.apertura, h.cierre
             FROM ssot.clubes c
             INNER JOIN ssot.horarios h ON h.club = c.club
             WHERE c.provincia = $1 AND c.localidad = $2 AND h.dia_semana = $3
             ORDER BY c.nombre, c.club`,
            [params.provincia, params.localidad, clock.dia_semana],
        );
        if (clubsResult.rows.length === 0) return [];

        const clubCodes = clubsResult.rows.map(c => c.club);
        const [canchasResult, reservedResult] = await Promise.all([
            db.query<{readonly club: string; readonly cancha: number; readonly nombre: string}>(
                `SELECT club, cancha, nombre
                 FROM ssot.canchas
                 WHERE club = ANY($1::text[])
                 ORDER BY club, cancha`,
                [clubCodes],
            ),
            db.query<{readonly club: string; readonly cancha: number; readonly hora: string}>(
                `SELECT club, cancha, hora
                 FROM ssot.bloques_reservados
                 WHERE club = ANY($1::text[]) AND fecha = $2`,
                [clubCodes, params.fecha],
            ),
        ]);

        const canchasByClub = new Map<string, {readonly cancha: number; readonly nombre: string}[]>(
            clubsResult.rows.map(c => [c.club, []]),
        );
        for (const ch of canchasResult.rows) {
            canchasByClub.get(ch.club)!.push({cancha: ch.cancha, nombre: ch.nombre});
        }

        const reservedByCourt = new Map<string, Set<number>>();
        for (const r of reservedResult.rows) {
            const key = `${r.club}\u0000${r.cancha}`;
            let set = reservedByCourt.get(key);
            if (!set) {
                set = new Set<number>();
                reservedByCourt.set(key, set);
            }
            set.add(timeToBlockIndex(r.hora));
        }

        const minIdx = params.hora_desde != null ? timeToBlockIndex(params.hora_desde) : 0;
        const maxExclusiveIdx = params.hora_hasta != null ? timeToBlockIndex(params.hora_hasta) : 48;
        const byHourIndex = new Map<number, OpcionHorario[]>();

        for (const club of clubsResult.rows) {
            const openIdx = timeToBlockIndex(club.apertura);
            const closeIdx = timeToBlockIndex(club.cierre);
            const firstStart = Math.max(openIdx, minIdx);
            const lastStart = Math.min(closeIdx - bloques, maxExclusiveIdx - 1);
            for (const cancha of canchasByClub.get(club.club)!) {
                const reserved = reservedByCourt.get(`${club.club}\u0000${cancha.cancha}`);
                for (let startIdx = firstStart; startIdx <= lastStart; startIdx++) {
                    const hora = blockIndexToTime(startIdx);
                    if (clock.es_hoy && hora <= clock.hora_actual) continue;
                    if (reserved && hasReservedBlock(reserved, startIdx, bloques)) continue;
                    let options = byHourIndex.get(startIdx);
                    if (!options) {
                        options = [];
                        byHourIndex.set(startIdx, options);
                    }
                    options.push({
                        club: club.club,
                        nombre_club: club.nombre,
                        cancha: cancha.cancha,
                        nombre_cancha: cancha.nombre,
                    });
                }
            }
        }

        return [...byHourIndex.entries()]
            .sort(([a], [b]) => a - b)
            .map(([idx, opciones]) => ({
                hora: blockIndexToTime(idx),
                opciones,
            }));
    },
});
