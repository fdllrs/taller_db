import {ApiRequestError, type ReservationWindow} from './api.js';
import {buildDateHeader, buildPlayerCircles, claveKey, isAbortError} from './cards.js';
import type {LocalidadItem} from './clubes.js';
import {dateRange, formatFechaTile} from './format.js';
import type {TabCleanup, TabContext, TabDefinition} from './tabs.js';
import {tabHref} from './url-state.js';

export type PartidaAbiertaItem = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly bloques: number;
    readonly nombre_club: string;
    readonly nombre_cancha: string;
    readonly jugadores: readonly string[];
};

export type PartidasTabOptions = {
    readonly renderTopSlot?: (container: HTMLElement, context: TabContext) => void | TabCleanup;
};

function errorMessage(error: unknown, fallback: string): string {
    if (error instanceof ApiRequestError) return error.message;
    return fallback;
}

function renderError(message: string, datasetKey: string, datasetValue = ''): HTMLParagraphElement {
    const p = document.createElement('p');
    p.className = 'err';
    p.dataset[datasetKey] = datasetValue;
    p.textContent = message;
    return p;
}

export function createPartidasTab(options: PartidasTabOptions = {}): TabDefinition {
    return {
        id: 'partidas',
        label: 'Partidas',
        render(container: HTMLElement, context: TabContext) {
            const controller = new AbortController();
            const {signal} = controller;

            const provinciaParam = context.urlState.params['provincia'];
            const localidadParam = context.urlState.params['localidad'];
            const fechaParam = context.urlState.params['fecha'];

            let busyKey: string | null = null;
            const errorsByKey = new Map<string, string>();
            let activeWindow: ReservationWindow | null = null;
            let activeLoc: LocalidadItem | null = null;
            let activeFecha: string | null = null;
            let cachedPartidas: readonly PartidaAbiertaItem[] | null = null;
            let listContainer: HTMLDivElement | null = null;

            let topSlot: HTMLDivElement | null = null;
            let topSlotCleanup: TabCleanup | undefined;
            if (options.renderTopSlot) {
                topSlot = document.createElement('div');
                topSlot.dataset['partidasTopSlot'] = '';
                const cleanup = options.renderTopSlot(topSlot, context);
                if (typeof cleanup === 'function') {
                    topSlotCleanup = cleanup;
                }
            }

            function buildShellPrefix(): HTMLElement[] {
                const heading = document.createElement('h1');
                heading.textContent = 'Partidas';
                return topSlot !== null ? [heading, topSlot] : [heading];
            }

            function renderCards(): void {
                if (!listContainer || !activeWindow || !cachedPartidas) return;
                if (cachedPartidas.length === 0) {
                    const empty = document.createElement('p');
                    empty.className = 'muted vacio';
                    empty.dataset['emptyPartidas'] = '';
                    empty.textContent = activeFecha !== null
                        ? 'No hay Partidas abiertas ese día.'
                        : 'No hay Partidas abiertas.';
                    listContainer.replaceChildren(empty);
                    return;
                }

                const cards: HTMLElement[] = [];
                for (const item of cachedPartidas) {
                    const key = claveKey(item);
                    const isBusy = busyKey === key;
                    const creator = item.jugadores[0] ?? '';
                    const isCreator = creator === context.user.usuario;
                    const isJoined = item.jugadores.includes(context.user.usuario);

                    const card = document.createElement('section');
                    card.className = 'card';
                    card.dataset['partidaCard'] = key;

                    const creatorEl = document.createElement('p');
                    creatorEl.className = 'muted';
                    creatorEl.dataset['partidaCreador'] = '';
                    creatorEl.textContent = `Creada por ${creator}`;

                    card.append(
                        buildDateHeader(item, activeWindow.desde),
                        buildPlayerCircles(item.jugadores),
                        creatorEl,
                    );

                    if (isCreator) {
                        const status = document.createElement('p');
                        status.className = 'muted';
                        status.dataset['partidaEstado'] = 'creador';
                        status.textContent = 'Sos el creador';
                        card.append(status);
                    } else if (isJoined) {
                        const status = document.createElement('p');
                        status.className = 'ok';
                        status.dataset['partidaEstado'] = 'anotado';
                        status.textContent = 'Estás anotado';

                        const leaveBtn = document.createElement('button');
                        leaveBtn.type = 'button';
                        leaveBtn.className = 'btn red';
                        leaveBtn.dataset['partidaSalir'] = key;
                        leaveBtn.disabled = isBusy;
                        leaveBtn.textContent = isBusy ? 'Saliendo…' : 'Salir';
                        leaveBtn.addEventListener('click', () => {
                            void runPartidaAction('salir', item, key);
                        });
                        card.append(status, leaveBtn);
                    } else {
                        const joinBtn = document.createElement('button');
                        joinBtn.type = 'button';
                        joinBtn.className = 'btn go';
                        joinBtn.dataset['partidaUnirse'] = key;
                        joinBtn.disabled = isBusy;
                        joinBtn.textContent = isBusy ? 'Anotando…' : 'Unirme';
                        joinBtn.addEventListener('click', () => {
                            void runPartidaAction('unirse', item, key);
                        });
                        card.append(joinBtn);
                    }

                    const cardErr = errorsByKey.get(key);
                    if (cardErr) {
                        card.append(renderError(cardErr, 'partidaError', key));
                    }

                    cards.push(card);
                }

                listContainer.replaceChildren(...cards);
            }

            async function loadPartidas(): Promise<void> {
                if (!listContainer || !activeLoc) return;
                if (!cachedPartidas) {
                    const loading = document.createElement('p');
                    loading.className = 'muted';
                    loading.textContent = 'Cargando Partidas...';
                    listContainer.replaceChildren(loading);
                }

                try {
                    const partidas = await context.api.callProcedure<readonly PartidaAbiertaItem[]>(
                        'listar_partidas_abiertas',
                        {
                            provincia: activeLoc.provincia,
                            localidad: activeLoc.localidad,
                            ...(activeFecha !== null ? {fecha: activeFecha} : {}),
                        },
                        signal,
                    );
                    if (signal.aborted) return;
                    cachedPartidas = partidas;
                    renderCards();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    listContainer.replaceChildren(
                        renderError(errorMessage(error, 'No se pudieron cargar las Partidas.'), 'partidasError'),
                    );
                }
            }

            async function runPartidaAction(
                procedure: 'unirse' | 'salir',
                item: PartidaAbiertaItem,
                key: string,
            ): Promise<void> {
                if (busyKey !== null) return;
                busyKey = key;
                errorsByKey.delete(key);
                renderCards();
                try {
                    await context.api.callProcedure(
                        procedure,
                        {
                            club: item.club,
                            cancha: item.cancha,
                            fecha: item.fecha,
                            hora_inicio: item.hora_inicio,
                        },
                        signal,
                    );
                    if (signal.aborted) return;
                    await loadPartidas();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    errorsByKey.set(key, errorMessage(error, 'No se pudo completar la operación.'));
                } finally {
                    busyKey = null;
                    if (!signal.aborted) renderCards();
                }
            }

            async function init(): Promise<void> {
                const sectionHeading = document.createElement('h4');
                sectionHeading.className = 'sec';
                sectionHeading.textContent = 'Partidas abiertas';

                const loading = document.createElement('p');
                loading.className = 'muted';
                loading.textContent = 'Cargando Partidas...';
                container.replaceChildren(...buildShellPrefix(), sectionHeading, loading);

                let localidades: readonly LocalidadItem[];
                let win: ReservationWindow;
                try {
                    [localidades, win] = await Promise.all([
                        context.api.callProcedure<readonly LocalidadItem[]>('listar_localidades', {}, signal),
                        context.api.getReservationWindow(signal),
                    ]);
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    container.replaceChildren(
                        ...buildShellPrefix(),
                        sectionHeading,
                        renderError(errorMessage(error, 'No se pudieron cargar las Partidas.'), 'partidasError'),
                    );
                    return;
                }
                if (signal.aborted) return;

                if (localidades.length === 0) {
                    const emptyCard = document.createElement('section');
                    emptyCard.className = 'card empty-state';
                    emptyCard.dataset['emptyTab'] = 'partidas';
                    const emptyMsg = document.createElement('p');
                    emptyMsg.className = 'muted';
                    emptyMsg.textContent = 'Todavía no hay Partidas abiertas para mostrar.';
                    emptyCard.append(emptyMsg);
                    container.replaceChildren(...buildShellPrefix(), sectionHeading, emptyCard);
                    return;
                }

                activeWindow = win;
                const foundLoc = localidades.find(
                    loc => loc.provincia === provinciaParam && loc.localidad === localidadParam,
                ) ?? localidades[0]!;
                activeLoc = foundLoc;

                const dates = dateRange(win.desde, win.hasta);
                activeFecha = fechaParam !== undefined && dates.includes(fechaParam) ? fechaParam : null;

                const locLabel = document.createElement('label');
                locLabel.className = 'loc';
                const locTitle = document.createElement('span');
                locTitle.textContent = 'Localidad';
                const select = document.createElement('select');
                select.dataset['partidasLocalidad'] = '';
                select.setAttribute('aria-label', 'Localidad');
                for (const loc of localidades) {
                    const opt = document.createElement('option');
                    opt.value = `${loc.provincia}\u0000${loc.localidad}`;
                    opt.textContent = `${loc.nombre}, ${loc.nombre_provincia}`;
                    opt.selected = loc.provincia === foundLoc.provincia && loc.localidad === foundLoc.localidad;
                    select.append(opt);
                }
                select.addEventListener('change', () => {
                    const [provincia = '', localidad = ''] = select.value.split('\u0000');
                    context.navigate(tabHref('partidas', {
                        provincia,
                        localidad,
                        ...(activeFecha !== null ? {fecha: activeFecha} : {}),
                    }));
                });
                locLabel.append(locTitle, select);

                const daysStrip = document.createElement('div');
                daysStrip.className = 'hs days gap';
                daysStrip.dataset['partidasDays'] = '';

                const todasBold = document.createElement('b');
                todasBold.textContent = 'Todas';
                daysStrip.append(context.createNav({
                    href: tabHref('partidas', {
                        provincia: foundLoc.provincia,
                        localidad: foundLoc.localidad,
                    }),
                    label: 'Todas',
                    active: activeFecha === null,
                    className: activeFecha === null ? 'cal todas on' : 'cal todas',
                    dataset: {partidasDate: 'todas'},
                    content: [todasBold],
                    onNavigate: href => context.navigate(href),
                }));

                for (const fecha of dates) {
                    const tile = formatFechaTile(fecha);
                    const dowEl = document.createElement('i');
                    dowEl.textContent = tile.dow;
                    const dayEl = document.createElement('b');
                    dayEl.textContent = tile.day;
                    const monthEl = document.createElement('i');
                    monthEl.textContent = tile.month;
                    const tileContent: HTMLElement[] = [dowEl, dayEl, monthEl];
                    if (fecha === win.desde) {
                        const hoyTag = document.createElement('em');
                        hoyTag.textContent = 'HOY';
                        tileContent.push(hoyTag);
                    }
                    const isSelected = activeFecha === fecha;
                    daysStrip.append(context.createNav({
                        href: tabHref('partidas', {
                            provincia: foundLoc.provincia,
                            localidad: foundLoc.localidad,
                            fecha,
                        }),
                        label: fecha,
                        active: isSelected,
                        className: isSelected ? 'cal on' : 'cal',
                        dataset: {partidasDate: fecha},
                        content: tileContent,
                        onNavigate: href => context.navigate(href),
                    }));
                }

                listContainer = document.createElement('div');
                listContainer.dataset['partidasList'] = '';

                container.replaceChildren(...buildShellPrefix(), sectionHeading, locLabel, daysStrip, listContainer);
                await loadPartidas();
            }

            void init();

            return () => {
                topSlotCleanup?.();
                controller.abort();
            };
        },
    };
}
