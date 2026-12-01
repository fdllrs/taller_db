export type HorarioRow = {
    readonly dia_semana: number;
    readonly apertura: string;
    readonly cierre: string;
};

export type BloqueEstado = {
    readonly hora: string;
    readonly libre: boolean;
};

export type FechaTileParts = {
    readonly dow: string;
    readonly day: string;
    readonly month: string;
};

const DIAS_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;
const DIAS_LARGO = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;
const DIAS_ISODOW = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;
const MESES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

function formatHoraCorta(hhmm: string): string {
    const hour = Number(hhmm.slice(0, 2));
    const minute = hhmm.slice(3, 5);
    return minute === '00' ? String(hour) : `${hour}:${minute}`;
}

export function formatHorario(rows: readonly HorarioRow[]): string {
    const byDay = new Map<number, HorarioRow>();
    for (const row of rows) {
        byDay.set(row.dia_semana, row);
    }
    const labelForDay = (day: number): string => {
        const row = byDay.get(day);
        return row ? `${formatHoraCorta(row.apertura)} a ${formatHoraCorta(row.cierre)}` : 'cerrado';
    };

    const runs: string[] = [];
    for (let start = 1; start <= 7;) {
        const text = labelForDay(start);
        let end = start;
        while (end + 1 <= 7 && labelForDay(end + 1) === text) {
            end++;
        }
        const dayPrefix = start === end
            ? DIAS_ISODOW[start]!
            : `${DIAS_ISODOW[start]!} a ${DIAS_ISODOW[end]!}`;
        runs.push(`${dayPrefix} ${text}`);
        start = end + 1;
    }
    return runs.join(' · ');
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

export function dateRange(desde: string, hasta: string): string[] {
    const dates: string[] = [];
    for (let cursor = desde; cursor <= hasta; cursor = addDays(cursor, 1)) {
        dates.push(cursor);
    }
    return dates;
}

export function formatFechaTile(fecha: string): FechaTileParts {
    const date = parseFechaUtc(fecha);
    return {
        dow: DIAS_CORTO[date.getUTCDay()]!.toUpperCase(),
        day: String(date.getUTCDate()),
        month: MESES[date.getUTCMonth()]!.slice(0, 3).toUpperCase(),
    };
}

export function formatFechaCorta(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_CORTO[date.getUTCDay()]!} ${date.getUTCDate()} ${MESES[date.getUTCMonth()]!.slice(0, 3)}`;
}

export function formatFechaLarga(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_LARGO[date.getUTCDay()]!} ${date.getUTCDate()} de ${MESES[date.getUTCMonth()]!}`;
}

function timeToBlockIndex(hora: string): number {
    return Number(hora.slice(0, 2)) * 2 + (hora.slice(3, 5) === '30' ? 1 : 0);
}

function blockIndexToTime(index: number): string {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? '00' : '30';
    return `${String(hour).padStart(2, '0')}:${minute}`;
}

export function formatRango(horaInicio: string, bloques: number): string {
    const fin = blockIndexToTime(timeToBlockIndex(horaInicio) + bloques);
    return `${horaInicio} – ${fin}`;
}

export function formatDuracion(bloques: number): string {
    if (bloques === 2) return '1 h';
    if (bloques === 3) return '1 h 30';
    if (bloques === 4) return '2 h';
    return `${bloques * 30} min`;
}

export function playerInitials(username: string): string {
    const parts = username.trim().split(/[\s._-]+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0]![0]!}${parts[1]![0]!}`.toUpperCase();
    }
    return username.trim().slice(0, 2).toUpperCase();
}

export function computeValidStarts(
    bloques: readonly BloqueEstado[],
    durationBlocks: number,
): string[] {
    const starts: string[] = [];
    for (let i = 0; i <= bloques.length - durationBlocks; i++) {
        let valid = true;
        const firstIdx = timeToBlockIndex(bloques[i]!.hora);
        for (let offset = 0; offset < durationBlocks; offset++) {
            const current = bloques[i + offset]!;
            if (!current.libre || timeToBlockIndex(current.hora) !== firstIdx + offset) {
                valid = false;
                break;
            }
        }
        if (valid) starts.push(bloques[i]!.hora);
    }
    return starts;
}
