import {ApiRequestError, type ReservationWindow} from './api.js';
import {
    computeValidStarts,
    dateRange,
    formatFechaLarga,
    formatFechaTile,
    formatHorario,
    formatRango,
    type BloqueEstado,
    type HorarioRow,
} from './format.js';
import type {FreeBlockSelection, TabContext, TabDefinition} from './tabs.js';
import {tabHref} from './url-state.js';

export type LocalidadItem = {
    readonly provincia: string;
    readonly nombre_provincia: string;
    readonly localidad: string;
    readonly nombre: string;
};

export type CanchaResumen = {
    readonly cancha: number;
    readonly nombre: string;
};

export type ClubListado = {
    readonly club: string;
    readonly nombre: string;
    readonly canchas: readonly CanchaResumen[];
    readonly horario: readonly HorarioRow[];
};

export type CanchaConBloques = {
    readonly cancha: number;
    readonly nombre: string;
    readonly bloques: readonly BloqueEstado[];
};

export type ClubDetalle = {
    readonly club: string;
    readonly nombre: string;
    readonly horario: {readonly apertura: string; readonly cierre: string} | null;
    readonly canchas: readonly CanchaConBloques[];
};

export type ClubesTabOptions = {
    readonly onSelectFreeBlock?: (selection: FreeBlockSelection) => void;
};

const DURATIONS: readonly (readonly [number, string])[] = [
    [2, '1 h'],
    [3, '1 h 30'],
    [4, '2 h'],
];

function errorMessage(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudieron cargar los datos. Volvé a intentar.';
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function renderMessageCard(text: string, datasetKey: string): HTMLElement {
    const card = document.createElement('section');
    card.className = 'card empty-state';
    card.dataset[datasetKey] = '';
    const msg = document.createElement('p');
    msg.className = 'muted';
    msg.textContent = text;
    card.append(msg);
    return card;
}

function renderError(message: string, datasetKey: string): HTMLParagraphElement {
    const p = document.createElement('p');
    p.className = 'err';
    p.dataset[datasetKey] = '';
    p.textContent = message;
    return p;
}

export function createClubesTab(options: ClubesTabOptions = {}): TabDefinition {
    let selectedBlocks = 2;
    const weeklyScheduleByClub = new Map<string, readonly HorarioRow[]>();

    return {
        id: 'clubes',
        label: 'Clubes',
        render(container: HTMLElement, context: TabContext) {
            const controller = new AbortController();
            const {signal} = controller;
            const selectHandler = options.onSelectFreeBlock ?? context.onSelectFreeBlock;

            const clubParam = context.urlState.params['club'];
            const provinciaParam = context.urlState.params['provincia'];
            const localidadParam = context.urlState.params['localidad'];
            const fechaParam = context.urlState.params['fecha'];

            if (clubParam) {
                void renderClubDetailView(
                    container,
                    context,
                    {
                        club: clubParam,
                        ...(provinciaParam !== undefined ? {provincia: provinciaParam} : {}),
                        ...(localidadParam !== undefined ? {localidad: localidadParam} : {}),
                        ...(fechaParam !== undefined ? {fecha: fechaParam} : {}),
                    },
                    signal,
                );
            } else {
                void renderClubesListView(
                    container,
                    context,
                    {
                        ...(provinciaParam !== undefined ? {provincia: provinciaParam} : {}),
                        ...(localidadParam !== undefined ? {localidad: localidadParam} : {}),
                    },
                    signal,
                );
            }

            return () => {
                controller.abort();
            };

            async function renderClubesListView(
                root: HTMLElement,
                ctx: TabContext,
                locFilter: {readonly provincia?: string; readonly localidad?: string},
                abortSignal: AbortSignal,
            ): Promise<void> {
                const heading = document.createElement('h1');
                heading.textContent = 'Clubes';
                const status = document.createElement('p');
                status.className = 'muted';
                status.textContent = 'Cargando localidades...';
                root.replaceChildren(heading, status);

                let localidades: readonly LocalidadItem[];
                try {
                    localidades = await ctx.api.callProcedure<readonly LocalidadItem[]>(
                        'listar_localidades',
                        {},
                        abortSignal,
                    );
                } catch (error) {
                    if (abortSignal.aborted || isAbortError(error)) return;
                    root.replaceChildren(heading, renderError(errorMessage(error), 'clubesError'));
                    return;
                }
                if (abortSignal.aborted) return;

                if (localidades.length === 0) {
                    root.replaceChildren(
                        heading,
                        renderMessageCard('Todavía no hay Clubes disponibles.', 'emptyTab'),
                    );
                    return;
                }

                const activeLoc = localidades.find(
                    loc => loc.provincia === locFilter.provincia && loc.localidad === locFilter.localidad,
                ) ?? localidades[0]!;

                const locLabel = document.createElement('label');
                locLabel.className = 'loc';
                const locTitle = document.createElement('span');
                locTitle.textContent = 'Localidad';
                const select = document.createElement('select');
                select.dataset['localidadSelect'] = '';
                select.setAttribute('aria-label', 'Localidad');
                for (const loc of localidades) {
                    const opt = document.createElement('option');
                    opt.value = `${loc.provincia}\u0000${loc.localidad}`;
                    opt.textContent = `${loc.nombre}, ${loc.nombre_provincia}`;
                    opt.selected = loc.provincia === activeLoc.provincia && loc.localidad === activeLoc.localidad;
                    select.append(opt);
                }
                select.addEventListener('change', () => {
                    const [provincia = '', localidad = ''] = select.value.split('\u0000');
                    ctx.navigate(tabHref('clubes', {provincia, localidad}));
                });
                locLabel.append(locTitle, select);

                const listContainer = document.createElement('div');
                listContainer.dataset['clubesList'] = '';
                const loadingClubs = document.createElement('p');
                loadingClubs.className = 'muted';
                loadingClubs.textContent = 'Cargando Clubes...';
                listContainer.append(loadingClubs);
                root.replaceChildren(heading, locLabel, listContainer);

                let clubs: readonly ClubListado[];
                try {
                    clubs = await ctx.api.callProcedure<readonly ClubListado[]>(
                        'listar_clubes',
                        {provincia: activeLoc.provincia, localidad: activeLoc.localidad},
                        abortSignal,
                    );
                } catch (error) {
                    if (abortSignal.aborted || isAbortError(error)) return;
                    listContainer.replaceChildren(renderError(errorMessage(error), 'clubesError'));
                    return;
                }
                if (abortSignal.aborted) return;

                if (clubs.length === 0) {
                    listContainer.replaceChildren(
                        renderMessageCard('No hay Clubes en esta localidad.', 'emptyClubes'),
                    );
                    return;
                }

                const nodes: HTMLElement[] = [];
                for (const club of clubs) {
                    weeklyScheduleByClub.set(club.club, club.horario);
                    const title = document.createElement('h3');
                    title.textContent = club.nombre;
                    const canchasInfo = document.createElement('p');
                    canchasInfo.className = 'muted';
                    canchasInfo.textContent = `${club.canchas.length} ${club.canchas.length === 1 ? 'Cancha' : 'Canchas'}`;
                    const horarioInfo = document.createElement('p');
                    horarioInfo.className = 'muted';
                    horarioInfo.textContent = formatHorario(club.horario);

                    const card = ctx.createNav({
                        href: tabHref('clubes', {
                            provincia: activeLoc.provincia,
                            localidad: activeLoc.localidad,
                            club: club.club,
                        }),
                        label: club.nombre,
                        className: 'card tap',
                        dataset: {clubCard: club.club},
                        content: [title, canchasInfo, horarioInfo],
                        onNavigate: href => ctx.navigate(href),
                    });
                    nodes.push(card);
                }
                listContainer.replaceChildren(...nodes);
            }

            async function renderClubDetailView(
                root: HTMLElement,
                ctx: TabContext,
                params: {
                    readonly club: string;
                    readonly provincia?: string;
                    readonly localidad?: string;
                    readonly fecha?: string;
                },
                abortSignal: AbortSignal,
            ): Promise<void> {
                const backHref = tabHref('clubes', {
                    ...(params.provincia ? {provincia: params.provincia} : {}),
                    ...(params.localidad ? {localidad: params.localidad} : {}),
                });
                const backLink = ctx.createNav({
                    href: backHref,
                    label: '‹ Clubes',
                    className: 'back',
                    dataset: {clubBack: ''},
                    onNavigate: href => ctx.navigate(href),
                });

                const loading = document.createElement('p');
                loading.className = 'muted';
                loading.textContent = 'Cargando Club...';
                root.replaceChildren(backLink, loading);

                let win: ReservationWindow;
                try {
                    win = await ctx.api.getReservationWindow(abortSignal);
                } catch (error) {
                    if (abortSignal.aborted || isAbortError(error)) return;
                    root.replaceChildren(backLink, renderError(errorMessage(error), 'clubError'));
                    return;
                }
                if (abortSignal.aborted) return;

                const activeFecha = params.fecha ?? win.desde;
                const dates = dateRange(win.desde, win.hasta);

                const daysStrip = document.createElement('div');
                daysStrip.className = 'hs days';
                daysStrip.dataset['clubDays'] = '';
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
                        const hoyBadge = document.createElement('em');
                        hoyBadge.textContent = 'HOY';
                        tileContent.push(hoyBadge);
                    }
                    const dayLink = ctx.createNav({
                        href: tabHref('clubes', {
                            ...(params.provincia ? {provincia: params.provincia} : {}),
                            ...(params.localidad ? {localidad: params.localidad} : {}),
                            club: params.club,
                            fecha,
                        }),
                        label: formatFechaLarga(fecha),
                        ariaLabel: formatFechaLarga(fecha),
                        active: fecha === activeFecha,
                        className: 'cal',
                        dataset: {clubDate: fecha},
                        content: tileContent,
                        onNavigate: href => ctx.navigate(href),
                    });
                    daysStrip.append(dayLink);
                }

                let detail: ClubDetalle;
                try {
                    detail = await ctx.api.callProcedure<ClubDetalle>(
                        'ver_club',
                        {club: params.club, fecha: activeFecha},
                        abortSignal,
                    );
                } catch (error) {
                    if (abortSignal.aborted || isAbortError(error)) return;
                    const fechaLabel = document.createElement('h4');
                    fechaLabel.textContent = 'Fecha';
                    root.replaceChildren(
                        backLink,
                        fechaLabel,
                        daysStrip,
                        renderError(errorMessage(error), 'clubError'),
                    );
                    return;
                }
                if (abortSignal.aborted) return;

                const heading = document.createElement('h1');
                heading.textContent = detail.nombre;

                const scheduleSummary = document.createElement('p');
                scheduleSummary.className = 'muted';
                scheduleSummary.dataset['clubHorario'] = '';
                const weekly = weeklyScheduleByClub.get(detail.club);
                if (weekly) {
                    scheduleSummary.textContent = formatHorario(weekly);
                } else if (detail.horario) {
                    scheduleSummary.textContent = `Horario del día: ${detail.horario.apertura} a ${detail.horario.cierre}`;
                } else {
                    scheduleSummary.textContent = 'Cerrado ese día';
                }

                const fechaHeading = document.createElement('h4');
                fechaHeading.textContent = 'Fecha';

                const fechaText = document.createElement('p');
                fechaText.className = 'fechatxt';
                fechaText.dataset['clubFecha'] = '';
                fechaText.textContent = formatFechaLarga(activeFecha);

                const durHeading = document.createElement('h4');
                durHeading.textContent = 'Duración';

                const durSeg = document.createElement('div');
                durSeg.className = 'seg';
                durSeg.dataset['clubDuracion'] = '';

                const feedback = document.createElement('p');
                feedback.className = 'slot-feedback ok';
                feedback.dataset['slotSelected'] = '';
                feedback.hidden = true;

                const courtsContainer = document.createElement('div');
                courtsContainer.dataset['clubCanchas'] = '';

                function renderDurationAndCourts(chosenHora?: {readonly cancha: number; readonly hora: string}): void {
                    const durButtons: HTMLButtonElement[] = [];
                    for (const [blocks, label] of DURATIONS) {
                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = selectedBlocks === blocks ? 'chip on' : 'chip';
                        btn.dataset['duracion'] = String(blocks);
                        btn.textContent = label;
                        btn.addEventListener('click', () => {
                            selectedBlocks = blocks;
                            feedback.hidden = true;
                            renderDurationAndCourts();
                        });
                        durButtons.push(btn);
                    }
                    durSeg.replaceChildren(...durButtons);

                    if (detail.horario === null) {
                        courtsContainer.replaceChildren(
                            renderMessageCard('El Club está cerrado este día.', 'clubClosed'),
                        );
                        return;
                    }

                    if (detail.canchas.length === 0) {
                        courtsContainer.replaceChildren(
                            renderMessageCard('Este Club todavía no tiene Canchas cargadas.', 'clubNoCourts'),
                        );
                        return;
                    }

                    const courtCards: HTMLElement[] = [];
                    for (const cancha of detail.canchas) {
                        const card = document.createElement('section');
                        card.className = 'card';
                        card.dataset['canchaCard'] = String(cancha.cancha);

                        const canchaHeading = document.createElement('h3');
                        canchaHeading.textContent = cancha.nombre;

                        const validStarts = new Set(computeValidStarts(cancha.bloques, selectedBlocks));
                        const timesWrap = document.createElement('div');
                        timesWrap.className = 'times';

                        for (const bloque of cancha.bloques) {
                            const canStart = validStarts.has(bloque.hora);
                            const btn = document.createElement('button');
                            btn.type = 'button';
                            const isChosen = chosenHora?.cancha === cancha.cancha && chosenHora.hora === bloque.hora;
                            btn.className = canStart ? (isChosen ? 'slot on' : 'slot') : 'slot busy';
                            btn.disabled = !canStart;
                            btn.dataset['slotHora'] = bloque.hora;
                            btn.dataset['slotState'] = canStart ? 'libre' : 'ocupado';
                            btn.textContent = bloque.hora;
                            if (canStart) {
                                btn.addEventListener('click', () => {
                                    const freeCanchas = detail.canchas
                                        .filter(other => computeValidStarts(other.bloques, selectedBlocks).includes(bloque.hora))
                                        .map(other => ({cancha: other.cancha, nombre: other.nombre}));
                                    const selection: FreeBlockSelection = {
                                        club: detail.club,
                                        nombreClub: detail.nombre,
                                        cancha: cancha.cancha,
                                        nombreCancha: cancha.nombre,
                                        fecha: activeFecha,
                                        horaInicio: bloque.hora,
                                        bloques: selectedBlocks,
                                        ...(freeCanchas.length > 1 ? {freeCanchas} : {}),
                                    };
                                    if (selectHandler) {
                                        selectHandler(selection);
                                        return;
                                    }
                                    feedback.textContent = `Elegiste ${cancha.nombre} · ${formatRango(bloque.hora, selectedBlocks)}`;
                                    feedback.hidden = false;
                                    renderDurationAndCourts({cancha: cancha.cancha, hora: bloque.hora});
                                });
                            }
                            timesWrap.append(btn);
                        }

                        card.append(canchaHeading, timesWrap);
                        if (validStarts.size === 0) {
                            const noneMsg = document.createElement('p');
                            noneMsg.className = 'muted';
                            noneMsg.textContent = 'Sin horarios libres para esta duración.';
                            card.append(noneMsg);
                        }
                        courtCards.push(card);
                    }
                    courtsContainer.replaceChildren(...courtCards);
                }

                renderDurationAndCourts();
                root.replaceChildren(
                    backLink,
                    heading,
                    scheduleSummary,
                    fechaHeading,
                    daysStrip,
                    fechaText,
                    durHeading,
                    durSeg,
                    feedback,
                    courtsContainer,
                );
            }
        },
    };
}
