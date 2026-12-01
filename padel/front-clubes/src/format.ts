export type AgendaHorario = {
    readonly apertura: string;
    readonly cierre: string;
};

export type AgendaCancha = {
    readonly cancha: number;
    readonly nombre: string;
};

export type AgendaReserva = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly hora_fin: string;
    readonly titular: string;
    readonly a_nombre_de: string | null;
    readonly partida: {readonly anotados: number} | null;
};

export type AgendaResult = {
    readonly horario: AgendaHorario | null;
    readonly canchas: readonly AgendaCancha[];
    readonly reservas: readonly AgendaReserva[];
};

export const BLOCK_HEIGHT_PX = 40;

const DIAS_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;
const DIAS_LARGO = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;
export const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'] as const;
export const HORA_BLOQUE_OPTIONS: readonly string[] = Array.from(
    {length: 49},
    (_, idx) => blockIndexToTime(idx),
);
const MESES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

export function timeToBlockIndex(hora: string): number {
    return Number(hora.slice(0, 2)) * 2 + (hora.slice(3, 5) === '30' ? 1 : 0);
}

export function blockIndexToTime(index: number): string {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? '00' : '30';
    return `${String(hour).padStart(2, '0')}:${minute}`;
}

function parseFechaUtc(fecha: string): Date {
    const year = Number(fecha.slice(0, 4));
    const month = Number(fecha.slice(5, 7));
    const day = Number(fecha.slice(8, 10));
    return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcDate(date: Date): string {
    const year = String(date.getUTCFullYear()).padStart(4, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const day = String(date.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function addDays(fecha: string, days: number): string {
    const date = parseFechaUtc(fecha);
    date.setUTCDate(date.getUTCDate() + days);
    return formatUtcDate(date);
}

export function isoDayOfWeek(fecha: string): number {
    const day = parseFechaUtc(fecha).getUTCDay();
    return day === 0 ? 7 : day;
}

export function weekDatesFor(fecha: string): readonly string[] {
    const monday = addDays(fecha, 1 - isoDayOfWeek(fecha));
    return Array.from({length: 7}, (_, idx) => addDays(monday, idx));
}

export function formatFechaCorta(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_CORTO[date.getUTCDay()]!} ${date.getUTCDate()} ${MESES[date.getUTCMonth()]!.slice(0, 3)}`;
}

export function formatFechaLarga(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_LARGO[date.getUTCDay()]!} ${date.getUTCDate()} de ${MESES[date.getUTCMonth()]!}`;
}

export function formatDuracion(bloques: number): string {
    const hours = Math.floor(bloques / 2);
    const half = bloques % 2 === 1;
    if (hours === 0) return '30 min';
    if (!half) return `${hours} h`;
    return `${hours} h 30`;
}

export function reservationDisplayName(reserva: Pick<AgendaReserva, 'titular' | 'a_nombre_de'>): string {
    const named = reserva.a_nombre_de?.trim() ?? '';
    return named !== '' ? named : reserva.titular;
}

export type ReservationKeyRef = Pick<AgendaReserva, 'club' | 'cancha' | 'fecha' | 'hora_inicio'>;

export function sameReservationKey(a: ReservationKeyRef, b: ReservationKeyRef): boolean {
    return a.club === b.club
        && a.cancha === b.cancha
        && a.fecha === b.fecha
        && a.hora_inicio === b.hora_inicio;
}

export function isRangeFree(
    reservas: readonly AgendaReserva[],
    cancha: number,
    startIdx: number,
    endIdx: number,
    bounds: {
        readonly openIdx: number;
        readonly closeIdx: number;
        readonly afterHora?: string | undefined;
        readonly exclude?: ReservationKeyRef | undefined;
    },
): boolean {
    if (endIdx - startIdx < 2) return false;
    if (startIdx < bounds.openIdx || endIdx > bounds.closeIdx) return false;
    if (bounds.afterHora !== undefined && blockIndexToTime(startIdx) <= bounds.afterHora) return false;
    for (const r of reservas) {
        if (r.cancha !== cancha) continue;
        if (bounds.exclude && sameReservationKey(r, bounds.exclude)) continue;
        const rStart = timeToBlockIndex(r.hora_inicio);
        const rEnd = timeToBlockIndex(r.hora_fin);
        if (startIdx < rEnd && endIdx > rStart) {
            return false;
        }
    }
    return true;
}

export function computeValidStartIndices(
    reservas: readonly AgendaReserva[],
    cancha: number,
    durBlocks: number,
    bounds: {
        readonly openIdx: number;
        readonly closeIdx: number;
        readonly afterHora?: string | undefined;
        readonly exclude?: ReservationKeyRef | undefined;
    },
): number[] {
    const starts: number[] = [];
    for (let idx = bounds.openIdx; idx <= bounds.closeIdx - durBlocks; idx++) {
        if (isRangeFree(reservas, cancha, idx, idx + durBlocks, bounds)) {
            starts.push(idx);
        }
    }
    return starts;
}
