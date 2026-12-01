export const DIAS_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'] as const;
export const DIAS_LARGO = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'] as const;
export const MESES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

export function parseFechaUtc(fecha: string): Date {
    const year = Number(fecha.slice(0, 4));
    const month = Number(fecha.slice(5, 7));
    const day = Number(fecha.slice(8, 10));
    return new Date(Date.UTC(year, month - 1, day));
}

export function formatUtcDate(date: Date): string {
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

export function formatFechaCorta(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_CORTO[date.getUTCDay()]!} ${date.getUTCDate()} ${MESES[date.getUTCMonth()]!.slice(0, 3)}`;
}

export function formatFechaLarga(fecha: string): string {
    const date = parseFechaUtc(fecha);
    return `${DIAS_LARGO[date.getUTCDay()]!} ${date.getUTCDate()} de ${MESES[date.getUTCMonth()]!}`;
}

export function timeToBlockIndex(hora: string): number {
    return Number(hora.slice(0, 2)) * 2 + (hora.slice(3, 5) === '30' ? 1 : 0);
}

export function blockIndexToTime(index: number): string {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? '00' : '30';
    return `${String(hour).padStart(2, '0')}:${minute}`;
}
