import {
    addDays,
    formatFechaCorta,
    formatFechaTile,
    formatRango,
    playerInitials,
} from './format.js';

export type ReservationCardHeaderData = {
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
};

export function claveKey(item: {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
}): string {
    return `${item.club}|${item.cancha}|${item.fecha}|${item.hora_inicio}`;
}

export function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

export function buildDateHeader(item: ReservationCardHeaderData, hoy: string): HTMLElement {
    const top = document.createElement('div');
    top.className = 'top';

    const tile = document.createElement('span');
    tile.className = 'cal st';
    const parts = formatFechaTile(item.fecha);
    const dowEl = document.createElement('i');
    dowEl.textContent = parts.dow;
    const dayEl = document.createElement('b');
    dayEl.textContent = parts.day;
    const monthEl = document.createElement('i');
    monthEl.textContent = parts.month;
    tile.append(dowEl, dayEl, monthEl);

    const inf = document.createElement('div');
    inf.className = 'inf';

    const title = document.createElement('h3');
    title.textContent = item.nombre_club;

    const courtTime = document.createElement('p');
    courtTime.textContent = `${item.nombre_cancha} · ${formatRango(item.hora_inicio, item.bloques)}`;

    const dateRow = document.createElement('p');
    dateRow.className = 'muted';
    dateRow.append(formatFechaCorta(item.fecha));
    if (item.fecha === hoy) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Hoy';
        dateRow.append(' ', tag);
    } else if (item.fecha === addDays(hoy, 1)) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Mañana';
        dateRow.append(' ', tag);
    }

    inf.append(title, courtTime, dateRow);
    top.append(tile, inf);
    return top;
}

export function buildPlayerCircles(jugadores: readonly string[]): HTMLElement {
    const row = document.createElement('div');
    row.className = 'lugares';
    for (let i = 0; i < 4; i++) {
        const circle = document.createElement('span');
        const player = jugadores[i];
        if (player !== undefined) {
            circle.className = 'lug on';
            circle.title = i === 0 ? `${player} (creador)` : player;
            circle.textContent = playerInitials(player);
        } else {
            circle.className = 'lug';
        }
        row.append(circle);
    }
    const count = document.createElement('b');
    count.textContent = `${jugadores.length}/4`;
    row.append(count);
    return row;
}
