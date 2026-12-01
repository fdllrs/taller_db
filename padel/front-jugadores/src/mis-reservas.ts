import {ApiRequestError, type ReservationWindow} from './api.js';
import {
    addDays,
    formatFechaCorta,
    formatFechaTile,
    formatRango,
    playerInitials,
} from './format.js';
import type {TabContext, TabDefinition} from './tabs.js';

export type MisReservasPartida = {
    readonly jugadores: readonly string[];
};

export type ReservaPropiaItem = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly partida: MisReservasPartida | null;
};

export type PartidaUnidaItem = {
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

export type MisReservasResponse = {
    readonly propias: readonly ReservaPropiaItem[];
    readonly unidas: readonly PartidaUnidaItem[];
};

export type MisReservasTabOptions = {
    readonly onOpenPartida?: (reserva: ReservaPropiaItem) => Promise<void> | void;
    readonly onLeavePartida?: (partida: PartidaUnidaItem) => Promise<void> | void;
};

function claveKey(item: {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
}): string {
    return `${item.club}|${item.cancha}|${item.fecha}|${item.hora_inicio}`;
}

function errorMessage(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudieron cargar las Reservas. Volvé a intentar.';
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function buildDateHeader(
    item: {
        readonly nombre_club: string;
        readonly nombre_cancha: string;
        readonly fecha: string;
        readonly hora_inicio: string;
        readonly bloques: number;
    },
    hoy: string,
): HTMLElement {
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

function buildPlayerCircles(jugadores: readonly string[]): HTMLElement {
    const row = document.createElement('div');
    row.className = 'lugares';
    for (let i = 0; i < 4; i++) {
        const circle = document.createElement('span');
        const player = jugadores[i];
        if (player !== undefined) {
            circle.className = 'lug on';
            circle.title = player;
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

export function createMisReservasTab(options: MisReservasTabOptions = {}): TabDefinition {
    return {
        id: 'mis-reservas',
        label: 'Mis reservas',
        render(container: HTMLElement, context: TabContext) {
            const controller = new AbortController();
            const {signal} = controller;
            const openPartidaHandler = options.onOpenPartida ?? context.onOpenPartida;
            const leavePartidaHandler = options.onLeavePartida ?? context.onLeavePartida;

            let confirmingKey: string | null = null;
            let busyKey: string | null = null;
            const errorsByKey = new Map<string, string>();
            let cachedWindow: ReservationWindow | null = null;
            let cachedData: MisReservasResponse | null = null;

            function renderErrorText(text: string): HTMLParagraphElement {
                const p = document.createElement('p');
                p.className = 'err';
                p.dataset['misReservasError'] = '';
                p.textContent = text;
                return p;
            }

            async function loadAndRender(): Promise<void> {
                const heading = document.createElement('h1');
                heading.textContent = 'Mis reservas';
                if (!cachedData) {
                    const loading = document.createElement('p');
                    loading.className = 'muted';
                    loading.textContent = 'Cargando Reservas...';
                    container.replaceChildren(heading, loading);
                }

                try {
                    const [win, data] = await Promise.all([
                        cachedWindow ? Promise.resolve(cachedWindow) : context.api.getReservationWindow(signal),
                        context.api.callProcedure<MisReservasResponse>('mis_reservas', {}, signal),
                    ]);
                    if (signal.aborted) return;
                    cachedWindow = win;
                    cachedData = data;
                    renderList(win.desde, data);
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    container.replaceChildren(heading, renderErrorText(errorMessage(error)));
                }
            }

            function renderList(hoy: string, data: MisReservasResponse): void {
                const heading = document.createElement('h1');
                heading.textContent = 'Mis reservas';
                const nodes: HTMLElement[] = [heading];

                if (data.propias.length === 0) {
                    const empty = document.createElement('p');
                    empty.className = 'muted empty-section';
                    empty.dataset['emptyPropias'] = '';
                    empty.textContent = 'Todavía no tenés Reservas.';
                    nodes.push(empty);
                } else {
                    for (const item of data.propias) {
                        const key = claveKey(item);
                        const isBusy = busyKey === key;
                        const isConfirming = confirmingKey === key;
                        const card = document.createElement('section');
                        card.className = 'card';
                        card.dataset['reservaPropia'] = key;

                        card.append(buildDateHeader(item, hoy));

                        if (item.partida !== null) {
                            const status = document.createElement('p');
                            status.className = 'muted';
                            status.textContent = `Partida ${item.partida.jugadores.length}/4`;
                            card.append(status, buildPlayerCircles(item.partida.jugadores));
                        } else if (openPartidaHandler) {
                            const openBtn = document.createElement('button');
                            openBtn.type = 'button';
                            openBtn.className = 'btn go';
                            openBtn.dataset['abrirPartida'] = key;
                            openBtn.disabled = isBusy;
                            openBtn.textContent = 'Abrir Partida';
                            openBtn.addEventListener('click', () => {
                                if (busyKey !== null) return;
                                busyKey = key;
                                errorsByKey.delete(key);
                                renderList(hoy, data);
                                void Promise.resolve(openPartidaHandler(item))
                                    .then(() => loadAndRender())
                                    .catch((error: unknown) => {
                                        if (signal.aborted) return;
                                        errorsByKey.set(key, errorMessage(error));
                                    })
                                    .finally(() => {
                                        busyKey = null;
                                        if (!signal.aborted && cachedWindow && cachedData) {
                                            renderList(cachedWindow.desde, cachedData);
                                        }
                                    });
                            });
                            card.append(openBtn);
                        }

                        if (isConfirming) {
                            const warn = document.createElement('p');
                            warn.className = 'err';
                            warn.dataset['cancelarAviso'] = key;
                            warn.textContent = item.partida !== null
                                ? '¿Cancelar esta Reserva? También se borra la Partida y se anota a todos afuera.'
                                : '¿Cancelar esta Reserva?';

                            const row = document.createElement('div');
                            row.className = 'row';

                            const yesBtn = document.createElement('button');
                            yesBtn.type = 'button';
                            yesBtn.className = 'btn red fill';
                            yesBtn.dataset['cancelarConfirmar'] = key;
                            yesBtn.disabled = isBusy;
                            yesBtn.textContent = isBusy ? 'Cancelando…' : 'Sí, cancelar';
                            yesBtn.addEventListener('click', () => {
                                if (busyKey !== null) return;
                                busyKey = key;
                                errorsByKey.delete(key);
                                renderList(hoy, data);
                                void context.api
                                    .callProcedure('cancelar_reserva', {
                                        club: item.club,
                                        cancha: item.cancha,
                                        fecha: item.fecha,
                                        hora_inicio: item.hora_inicio,
                                    }, signal)
                                    .then(() => {
                                        confirmingKey = null;
                                        return loadAndRender();
                                    })
                                    .catch((error: unknown) => {
                                        if (signal.aborted || isAbortError(error)) return;
                                        confirmingKey = null;
                                        errorsByKey.set(key, errorMessage(error));
                                    })
                                    .finally(() => {
                                        busyKey = null;
                                        if (!signal.aborted && cachedWindow && cachedData) {
                                            renderList(cachedWindow.desde, cachedData);
                                        }
                                    });
                            });

                            const noBtn = document.createElement('button');
                            noBtn.type = 'button';
                            noBtn.className = 'btn sec';
                            noBtn.dataset['cancelarNo'] = key;
                            noBtn.disabled = isBusy;
                            noBtn.textContent = 'No';
                            noBtn.addEventListener('click', () => {
                                confirmingKey = null;
                                renderList(hoy, data);
                            });

                            row.append(yesBtn, noBtn);
                            card.append(warn, row);
                        } else {
                            const cancelBtn = document.createElement('button');
                            cancelBtn.type = 'button';
                            cancelBtn.className = 'btn red';
                            cancelBtn.dataset['cancelarPedir'] = key;
                            cancelBtn.disabled = isBusy;
                            cancelBtn.textContent = 'Cancelar Reserva';
                            cancelBtn.addEventListener('click', () => {
                                confirmingKey = key;
                                errorsByKey.delete(key);
                                renderList(hoy, data);
                            });
                            card.append(cancelBtn);
                        }

                        const cardErr = errorsByKey.get(key);
                        if (cardErr) {
                            const errP = document.createElement('p');
                            errP.className = 'err';
                            errP.dataset['reservaError'] = key;
                            errP.textContent = cardErr;
                            card.append(errP);
                        }

                        nodes.push(card);
                    }
                }

                const unidasHeading = document.createElement('h4');
                unidasHeading.textContent = 'Partidas a las que me sumé';
                nodes.push(unidasHeading);

                if (data.unidas.length === 0) {
                    const empty = document.createElement('p');
                    empty.className = 'muted empty-section';
                    empty.dataset['emptyUnidas'] = '';
                    empty.textContent = 'No estás anotado en ninguna Partida.';
                    nodes.push(empty);
                } else {
                    for (const item of data.unidas) {
                        const key = claveKey(item);
                        const isBusy = busyKey === key;
                        const card = document.createElement('section');
                        card.className = 'card';
                        card.dataset['partidaUnida'] = key;

                        const creator = document.createElement('p');
                        creator.className = 'muted';
                        creator.textContent = `Creada por ${item.creador}`;

                        card.append(buildDateHeader(item, hoy), buildPlayerCircles(item.jugadores), creator);

                        if (leavePartidaHandler) {
                            const leaveBtn = document.createElement('button');
                            leaveBtn.type = 'button';
                            leaveBtn.className = 'btn red';
                            leaveBtn.dataset['salirPartida'] = key;
                            leaveBtn.disabled = isBusy;
                            leaveBtn.textContent = isBusy ? 'Saliendo…' : 'Salir';
                            leaveBtn.addEventListener('click', () => {
                                if (busyKey !== null) return;
                                busyKey = key;
                                errorsByKey.delete(key);
                                renderList(hoy, data);
                                void Promise.resolve(leavePartidaHandler(item))
                                    .then(() => loadAndRender())
                                    .catch((error: unknown) => {
                                        if (signal.aborted) return;
                                        errorsByKey.set(key, errorMessage(error));
                                    })
                                    .finally(() => {
                                        busyKey = null;
                                        if (!signal.aborted && cachedWindow && cachedData) {
                                            renderList(cachedWindow.desde, cachedData);
                                        }
                                    });
                            });
                            card.append(leaveBtn);
                        }

                        const cardErr = errorsByKey.get(key);
                        if (cardErr) {
                            const errP = document.createElement('p');
                            errP.className = 'err';
                            errP.dataset['partidaError'] = key;
                            errP.textContent = cardErr;
                            card.append(errP);
                        }

                        nodes.push(card);
                    }
                }

                container.replaceChildren(...nodes);
            }

            void loadAndRender();

            return () => {
                controller.abort();
            };
        },
    };
}
