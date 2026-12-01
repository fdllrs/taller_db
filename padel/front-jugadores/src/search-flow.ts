import {ApiRequestError, type ApiClient, type ReservationWindow} from './api.js';
import type {LocalidadItem} from './clubes.js';
import {
    dateRange,
    formatDuracion,
    formatFechaCorta,
    formatFechaLarga,
    formatRango,
} from './format.js';
import type {FreeBlockSelection} from './tabs.js';

export type FranjaKey = '' | 'manana' | 'tarde' | 'noche';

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

export type SearchFlowState = {
    localidad: LocalidadItem | null;
    fecha: string | null;
    franja: FranjaKey;
    bloques: number;
    hora: string;
    touched: boolean;
};

export type MountSearchFlowOptions = {
    readonly api: ApiClient;
    readonly state?: SearchFlowState;
    readonly onSelectFreeBlock?: (selection: FreeBlockSelection) => void;
};

export type SearchFlowController = {
    readonly close: () => void;
    readonly destroy: () => void;
};

type FranjaDef = {
    readonly key: FranjaKey;
    readonly title: string;
    readonly subtitle: string;
    readonly shortLabel: string;
    readonly hora_desde?: string;
    readonly hora_hasta?: string;
};

const FRANJAS: readonly FranjaDef[] = [
    {key: '', title: 'Cualquier hora', subtitle: 'Sin filtro', shortLabel: 'Cualquier hora'},
    {key: 'manana', title: 'Mañana', subtitle: '8–12 h', shortLabel: 'Mañana', hora_desde: '08:00', hora_hasta: '12:00'},
    {key: 'tarde', title: 'Tarde', subtitle: '12–18 h', shortLabel: 'Tarde', hora_desde: '12:00', hora_hasta: '18:00'},
    {key: 'noche', title: 'Noche', subtitle: '18–24 h', shortLabel: 'Noche', hora_desde: '18:00', hora_hasta: '24:00'},
];

const DURATIONS: readonly (readonly [number, string])[] = [
    [2, '1 h'],
    [3, '1 h 30'],
    [4, '2 h'],
];

const STEP_TITLES = ['¿Qué día?', '¿A qué hora?', '¿Dónde?'] as const;

const MESES_TITULO = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
] as const;

const WEEKDAY_LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;

type SvgShape =
    | {readonly tag: 'circle'; readonly attrs: Readonly<Record<string, string>>}
    | {readonly tag: 'path'; readonly attrs: Readonly<Record<string, string>>};

const FRANJA_ICONS: Readonly<Record<FranjaKey, readonly SvgShape[]>> = {
    '': [
        {tag: 'circle', attrs: {cx: '12', cy: '12', r: '9'}},
        {tag: 'path', attrs: {d: 'M12 7v5l3 2'}},
    ],
    manana: [
        {tag: 'path', attrs: {d: 'M5 17a7 7 0 0114 0M3 17h18M12 4v3M5 8l2 2M19 8l-2 2'}},
    ],
    tarde: [
        {tag: 'circle', attrs: {cx: '12', cy: '12', r: '4'}},
        {tag: 'path', attrs: {d: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4'}},
    ],
    noche: [
        {tag: 'path', attrs: {d: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z'}},
    ],
};

function createSvgElement(tag: string): Element {
    return typeof document.createElementNS === 'function'
        ? document.createElementNS('http://www.w3.org/2000/svg', tag)
        : document.createElement(tag);
}

function buildSvg(
    size: number,
    strokeWidth: string,
    shapes: readonly SvgShape[],
    className?: string,
): Element {
    const svg = createSvgElement('svg');
    if (className) svg.setAttribute('class', className);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', strokeWidth);
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const shape of shapes) {
        const node = createSvgElement(shape.tag);
        for (const [key, value] of Object.entries(shape.attrs)) {
            node.setAttribute(key, value);
        }
        svg.append(node);
    }
    return svg;
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function errorMessage(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudieron cargar los horarios. Volvé a intentar.';
}

function getFranja(key: FranjaKey): FranjaDef {
    return FRANJAS.find(f => f.key === key) ?? FRANJAS[0]!;
}

export function createSearchFlowState(): SearchFlowState {
    return {
        localidad: null,
        fecha: null,
        franja: '',
        bloques: 2,
        hora: '',
        touched: false,
    };
}

export function formatSearchSummary(state: SearchFlowState): string {
    if (!state.touched || !state.localidad || !state.fecha) {
        return 'Elegí dónde y cuándo';
    }
    const franja = getFranja(state.franja);
    return [
        state.localidad.nombre,
        formatFechaCorta(state.fecha),
        franja.shortLabel,
        formatDuracion(state.bloques),
    ].join(' · ');
}

export function mountSearchFlow(
    container: HTMLElement,
    options: MountSearchFlowOptions,
): SearchFlowController {
    const state = options.state ?? createSearchFlowState();
    let destroyed = false;
    let open = false;
    let step: 1 | 2 | 3 = 1;
    let anim: '' | 'p' | 'f' | 'b' = '';

    let localidades: readonly LocalidadItem[] = [];
    let windowRange: ReservationWindow | null = null;
    let bootstrapLoading = false;
    let bootstrapError = '';
    let bootstrapController: AbortController | null = null;

    let horarios: readonly HorarioDisponible[] = [];
    let searchLoading = false;
    let searchError = '';
    let searchController: AbortController | null = null;

    const ctaBtn = document.createElement('button');
    ctaBtn.type = 'button';
    ctaBtn.className = 'cta';
    ctaBtn.dataset['searchCta'] = '';

    const ctaIcon = buildSvg(26, '2.4', [
        {tag: 'circle', attrs: {cx: '11', cy: '11', r: '7'}},
        {tag: 'path', attrs: {d: 'M20 20l-4-4'}},
    ]);
    const ctaTextWrap = document.createElement('span');
    const ctaTitle = document.createElement('b');
    ctaTitle.textContent = 'Reservar una Cancha';
    const ctaSub = document.createElement('small');
    ctaSub.dataset['searchCtaSub'] = '';
    ctaSub.textContent = formatSearchSummary(state);
    ctaTextWrap.append(ctaTitle, ctaSub);
    const ctaArrow = buildSvg(22, '2.6', [{tag: 'path', attrs: {d: 'M9 5l7 7-7 7'}}], 'arrow');
    ctaBtn.append(ctaIcon, ctaTextWrap, ctaArrow);

    const overlayHost = document.createElement('div');
    overlayHost.dataset['searchOverlay'] = '';

    container.append(ctaBtn, overlayHost);

    function syncCtaSummary(): void {
        ctaSub.textContent = formatSearchSummary(state);
    }

    function clearChosenTime(): void {
        state.hora = '';
        state.touched = true;
        syncCtaSummary();
    }

    function abortBootstrap(): void {
        if (bootstrapController) {
            bootstrapController.abort();
            bootstrapController = null;
        }
    }

    function abortSearch(): void {
        if (searchController) {
            searchController.abort();
            searchController = null;
        }
    }

    function close(): void {
        if (!open) return;
        open = false;
        anim = '';
        abortBootstrap();
        abortSearch();
        overlayHost.replaceChildren();
    }

    function onKeyDown(event: KeyboardEvent): void {
        if (event.key !== 'Escape' || !open) return;
        const sheetOpen = typeof document.querySelector === 'function'
            && document.querySelector('[data-booking-sheet]') !== null;
        if (!sheetOpen) {
            close();
        }
    }

    function openBookingForOption(
        chosen: OpcionHorario,
        allOptionsAtHour: readonly OpcionHorario[],
    ): void {
        if (!state.fecha || !state.hora) return;
        const freeCanchas = allOptionsAtHour
            .filter(opt => opt.club === chosen.club)
            .map(opt => ({cancha: opt.cancha, nombre: opt.nombre_cancha}));
        options.onSelectFreeBlock?.({
            club: chosen.club,
            nombreClub: chosen.nombre_club,
            cancha: chosen.cancha,
            nombreCancha: chosen.nombre_cancha,
            fecha: state.fecha,
            horaInicio: state.hora,
            bloques: state.bloques,
            ...(freeCanchas.length > 1 ? {freeCanchas} : {}),
        });
    }

    async function loadStep1Data(): Promise<void> {
        abortBootstrap();
        const controller = new AbortController();
        bootstrapController = controller;
        bootstrapLoading = true;
        bootstrapError = '';
        renderOverlay();

        try {
            const [locs, win] = await Promise.all([
                options.api.callProcedure<readonly LocalidadItem[]>('listar_localidades', {}, controller.signal),
                options.api.getReservationWindow(controller.signal),
            ]);
            if (destroyed || controller.signal.aborted) return;
            bootstrapLoading = false;
            localidades = locs;
            windowRange = win;

            if (locs.length > 0) {
                const matched = state.localidad
                    ? locs.find(l => l.provincia === state.localidad!.provincia && l.localidad === state.localidad!.localidad)
                    : undefined;
                state.localidad = matched ?? locs[0]!;
            } else {
                state.localidad = null;
            }

            if (!state.fecha || state.fecha < win.desde || state.fecha > win.hasta) {
                state.fecha = win.desde;
            }
            syncCtaSummary();
            renderOverlay();
        } catch (error) {
            if (destroyed || controller.signal.aborted || isAbortError(error)) return;
            bootstrapLoading = false;
            bootstrapError = errorMessage(error);
            renderOverlay();
        }
    }

    async function loadHorarios(): Promise<void> {
        if (!state.localidad || !state.fecha) return;
        abortSearch();
        const controller = new AbortController();
        searchController = controller;
        searchLoading = true;
        searchError = '';
        horarios = [];
        renderOverlay();

        const franja = getFranja(state.franja);
        try {
            const rows = await options.api.callProcedure<readonly HorarioDisponible[]>(
                'buscar_horarios',
                {
                    provincia: state.localidad.provincia,
                    localidad: state.localidad.localidad,
                    fecha: state.fecha,
                    ...(franja.hora_desde !== undefined ? {hora_desde: franja.hora_desde} : {}),
                    ...(franja.hora_hasta !== undefined ? {hora_hasta: franja.hora_hasta} : {}),
                    bloques: state.bloques,
                },
                controller.signal,
            );
            if (destroyed || controller.signal.aborted) return;
            searchLoading = false;
            horarios = rows;
            if (step === 3 && !rows.some(r => r.hora === state.hora)) {
                step = 2;
                state.hora = '';
            }
            renderOverlay();
        } catch (error) {
            if (destroyed || controller.signal.aborted || isAbortError(error)) return;
            searchLoading = false;
            searchError = errorMessage(error);
            renderOverlay();
        }
    }

    function goToStep(nextStep: 1 | 2 | 3, direction: 'f' | 'b'): void {
        step = nextStep;
        anim = direction;
        if (nextStep === 2) {
            void loadHorarios();
            return;
        }
        renderOverlay();
    }

    function buildHeaderResumen(): string {
        if (step === 1 || !state.localidad || !state.fecha) return '\u00A0';
        const parts = [state.localidad.nombre, formatFechaLarga(state.fecha)];
        if (step === 3) {
            parts.push(getFranja(state.franja).shortLabel, formatDuracion(state.bloques), state.hora);
        }
        return parts.join(' · ');
    }

    function buildCalendar(win: ReservationWindow): HTMLElement[] {
        const dates = dateRange(win.desde, win.hasta);
        const monthKeys: string[] = [];
        for (const fecha of dates) {
            const key = fecha.slice(0, 7);
            if (!monthKeys.includes(key)) monthKeys.push(key);
        }

        const nodes: HTMLElement[] = [];
        for (const monthKey of monthKeys) {
            const year = Number(monthKey.slice(0, 4));
            const month = Number(monthKey.slice(5, 7));
            const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
            const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
            const lead = (firstOfMonth.getUTCDay() + 6) % 7;

            const enabledDays: number[] = [];
            for (let dayIdx = 0; dayIdx < daysInMonth; dayIdx++) {
                const fechaStr = `${monthKey}-${String(dayIdx + 1).padStart(2, '0')}`;
                if (fechaStr >= win.desde && fechaStr <= win.hasta) {
                    enabledDays.push(dayIdx);
                }
            }
            const firstRow = Math.floor((enabledDays[0]! + lead) / 7);
            const lastRow = Math.floor((enabledDays.at(-1)! + lead) / 7);

            const heading = document.createElement('h3');
            heading.className = 'mes';
            heading.textContent = `${MESES_TITULO[month - 1]!} ${year}`;
            nodes.push(heading);

            const grid = document.createElement('div');
            grid.className = 'cal7';
            grid.dataset['searchCalendar'] = monthKey;

            for (const letter of WEEKDAY_LETTERS) {
                const colHead = document.createElement('b');
                colHead.textContent = letter;
                grid.append(colHead);
            }

            if (firstRow === 0) {
                for (let i = 0; i < lead; i++) {
                    grid.append(document.createElement('span'));
                }
            }

            for (let dayIdx = 0; dayIdx < daysInMonth; dayIdx++) {
                const row = Math.floor((dayIdx + lead) / 7);
                if (row < firstRow || row > lastRow) continue;
                const fechaStr = `${monthKey}-${String(dayIdx + 1).padStart(2, '0')}`;
                const enabled = fechaStr >= win.desde && fechaStr <= win.hasta;
                const cell = document.createElement('button');
                cell.type = 'button';
                if (enabled) {
                    cell.className = state.fecha === fechaStr ? 'd on' : 'd';
                    cell.dataset['searchDay'] = fechaStr;
                    cell.setAttribute('aria-label', formatFechaLarga(fechaStr));
                    cell.append(String(dayIdx + 1));
                    if (fechaStr === win.desde) {
                        const hoyTag = document.createElement('em');
                        hoyTag.textContent = 'HOY';
                        cell.append(hoyTag);
                    }
                    cell.addEventListener('click', () => {
                        state.fecha = fechaStr;
                        clearChosenTime();
                        goToStep(2, 'f');
                    });
                } else {
                    cell.className = 'd off';
                    cell.disabled = true;
                    cell.dataset['searchDayOff'] = fechaStr;
                    cell.textContent = String(dayIdx + 1);
                }
                grid.append(cell);
            }

            nodes.push(grid);
        }
        return nodes;
    }

    function renderStep1(stepWrap: HTMLElement): void {
        if (bootstrapLoading) {
            const p = document.createElement('p');
            p.className = 'muted';
            p.dataset['searchLoading'] = '';
            p.textContent = 'Cargando disponibilidad...';
            stepWrap.append(p);
            return;
        }
        if (bootstrapError) {
            const err = document.createElement('p');
            err.className = 'err';
            err.dataset['searchError'] = '';
            err.textContent = bootstrapError;
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'btn sec full';
            retry.textContent = 'Reintentar';
            retry.addEventListener('click', () => {
                void loadStep1Data();
            });
            stepWrap.append(err, retry);
            return;
        }
        if (localidades.length === 0 || windowRange === null) {
            const empty = document.createElement('p');
            empty.className = 'muted vacio';
            empty.dataset['searchNoLocalidades'] = '';
            empty.textContent = 'Todavía no hay Clubes disponibles.';
            stepWrap.append(empty);
            return;
        }

        const locLabel = document.createElement('label');
        locLabel.className = 'loc';
        locLabel.append('Jugás en');
        const select = document.createElement('select');
        select.dataset['searchLocalidad'] = '';
        select.setAttribute('aria-label', 'Localidad');
        for (const loc of localidades) {
            const opt = document.createElement('option');
            opt.value = `${loc.provincia}\u0000${loc.localidad}`;
            opt.textContent = `${loc.nombre}, ${loc.nombre_provincia}`;
            opt.selected = state.localidad !== null
                && loc.provincia === state.localidad.provincia
                && loc.localidad === state.localidad.localidad;
            select.append(opt);
        }
        select.addEventListener('change', () => {
            const [provincia = '', localidad = ''] = select.value.split('\u0000');
            const chosen = localidades.find(l => l.provincia === provincia && l.localidad === localidad);
            if (chosen) {
                state.localidad = chosen;
                clearChosenTime();
            }
        });
        locLabel.append(select);
        stepWrap.append(locLabel, ...buildCalendar(windowRange));
    }

    function renderStep2(stepWrap: HTMLElement): void {
        const fgrid = document.createElement('div');
        fgrid.className = 'fgrid';
        for (const franja of FRANJAS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = state.franja === franja.key ? 'fcard on' : 'fcard';
            btn.dataset['searchFranja'] = franja.key;
            const icon = buildSvg(26, '1.8', FRANJA_ICONS[franja.key]);
            const title = document.createElement('b');
            title.textContent = franja.title;
            const subtitle = document.createElement('small');
            subtitle.textContent = franja.subtitle;
            btn.append(icon, title, subtitle);
            btn.addEventListener('click', () => {
                state.franja = franja.key;
                clearChosenTime();
                anim = '';
                void loadHorarios();
            });
            fgrid.append(btn);
        }

        const durHeading = document.createElement('h4');
        durHeading.textContent = 'Duración';
        const durSeg = document.createElement('div');
        durSeg.className = 'seg';
        for (const [blocks, label] of DURATIONS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = state.bloques === blocks ? 'chip on' : 'chip';
            btn.dataset['searchDuracion'] = String(blocks);
            btn.textContent = label;
            btn.addEventListener('click', () => {
                state.bloques = blocks;
                clearChosenTime();
                anim = '';
                void loadHorarios();
            });
            durSeg.append(btn);
        }

        const timesHeading = document.createElement('h4');
        timesHeading.textContent = 'Horarios libres';
        stepWrap.append(fgrid, durHeading, durSeg, timesHeading);

        if (searchLoading) {
            const p = document.createElement('p');
            p.className = 'muted';
            p.dataset['searchLoading'] = '';
            p.textContent = 'Buscando horarios...';
            stepWrap.append(p);
            return;
        }
        if (searchError) {
            const err = document.createElement('p');
            err.className = 'err';
            err.dataset['searchError'] = '';
            err.textContent = searchError;
            stepWrap.append(err);
            return;
        }
        if (horarios.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'muted vacio';
            empty.dataset['searchEmpty'] = '';
            empty.textContent = 'No hay horarios libres. Probá otro horario u otro día.';
            const changeDayBtn = document.createElement('button');
            changeDayBtn.type = 'button';
            changeDayBtn.className = 'btn sec full';
            changeDayBtn.dataset['searchChangeDay'] = '';
            changeDayBtn.textContent = 'Cambiar de día';
            changeDayBtn.addEventListener('click', () => {
                goToStep(1, 'b');
            });
            stepWrap.append(empty, changeDayBtn);
            return;
        }

        const grid = document.createElement('div');
        grid.className = 'times g';
        grid.dataset['searchTimes'] = '';
        for (const entry of horarios) {
            const slotBtn = document.createElement('button');
            slotBtn.type = 'button';
            slotBtn.className = state.hora === entry.hora ? 'slot on' : 'slot';
            slotBtn.dataset['searchHora'] = entry.hora;
            slotBtn.append(entry.hora);
            const countEl = document.createElement('small');
            countEl.textContent = `${entry.opciones.length} ${entry.opciones.length === 1 ? 'Cancha' : 'Canchas'}`;
            slotBtn.append(countEl);
            slotBtn.addEventListener('click', () => {
                state.hora = entry.hora;
                state.touched = true;
                syncCtaSummary();
                if (entry.opciones.length === 1) {
                    openBookingForOption(entry.opciones[0]!, entry.opciones);
                    return;
                }
                goToStep(3, 'f');
            });
            grid.append(slotBtn);
        }
        stepWrap.append(grid);
    }

    function renderStep3(stepWrap: HTMLElement): void {
        const entry = horarios.find(h => h.hora === state.hora);
        if (!entry || entry.opciones.length === 0) {
            step = 2;
            state.hora = '';
            renderStep2(stepWrap);
            return;
        }
        const opciones = entry.opciones;
        const first = opciones[0]!;

        const igualBtn = document.createElement('button');
        igualBtn.type = 'button';
        igualBtn.className = 'btn go full igual';
        igualBtn.dataset['searchIgual'] = '';
        const igualTitle = document.createElement('b');
        igualTitle.textContent = 'Me da igual';
        const igualSub = document.createElement('small');
        igualSub.textContent = `Te reservamos ${first.nombre_club} · ${first.nombre_cancha}`;
        igualBtn.append(igualTitle, igualSub);
        igualBtn.addEventListener('click', () => {
            openBookingForOption(first, opciones);
        });
        stepWrap.append(igualBtn);

        const byClub = new Map<string, {readonly nombreClub: string; readonly courts: OpcionHorario[]}>();
        for (const opt of opciones) {
            let group = byClub.get(opt.club);
            if (!group) {
                group = {nombreClub: opt.nombre_club, courts: []};
                byClub.set(opt.club, group);
            }
            group.courts.push(opt);
        }

        for (const [clubCode, group] of byClub.entries()) {
            const clubHeading = document.createElement('h4');
            clubHeading.textContent = group.nombreClub;
            stepWrap.append(clubHeading);

            for (const opt of group.courts) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'opt';
                btn.dataset['searchOption'] = `${clubCode}:${opt.cancha}`;
                btn.dataset['club'] = clubCode;
                btn.dataset['cancha'] = String(opt.cancha);
                const textWrap = document.createElement('span');
                const courtTitle = document.createElement('b');
                courtTitle.textContent = opt.nombre_cancha;
                const rangeSub = document.createElement('small');
                rangeSub.textContent = `Libre de ${formatRango(state.hora, state.bloques)}`;
                textWrap.append(courtTitle, rangeSub);
                const chev = buildSvg(22, '2.4', [{tag: 'path', attrs: {d: 'M9 5l7 7-7 7'}}], 'chev');
                btn.append(textWrap, chev);
                btn.addEventListener('click', () => {
                    openBookingForOption(opt, opciones);
                });
                stepWrap.append(btn);
            }
        }
    }

    function renderOverlay(): void {
        if (!open || destroyed) return;

        const scrim = document.createElement('div');
        scrim.className = 'scrim pscrim';
        scrim.dataset['searchScrim'] = '';
        scrim.addEventListener('click', event => {
            if (event.target === scrim) close();
        });

        const modal = document.createElement('section');
        modal.className = anim === 'p' ? 'busqueda in' : 'busqueda';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.dataset['searchModal'] = String(step);

        const head = document.createElement('div');
        head.className = 'phead';

        const nav = document.createElement('div');
        nav.className = 'nav';
        if (step > 1) {
            const backBtn = document.createElement('button');
            backBtn.type = 'button';
            backBtn.className = 'x';
            backBtn.dataset['searchBack'] = '';
            backBtn.setAttribute('aria-label', 'Atrás');
            backBtn.append(buildSvg(22, '2.6', [{tag: 'path', attrs: {d: 'M15 5l-7 7 7 7'}}]));
            backBtn.addEventListener('click', () => {
                goToStep((step - 1) as 1 | 2, 'b');
            });
            nav.append(backBtn);
        }
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'x';
        closeBtn.dataset['searchClose'] = '';
        closeBtn.setAttribute('aria-label', 'Cerrar');
        closeBtn.textContent = '✕';
        closeBtn.addEventListener('click', close);
        nav.append(closeBtn);

        const prog = document.createElement('div');
        prog.className = 'prog';
        for (let i = 1; i <= 3; i++) {
            const bar = document.createElement('i');
            if (i <= step) bar.className = 'on';
            prog.append(bar);
        }

        const title = document.createElement('h2');
        title.textContent = STEP_TITLES[step - 1]!;

        const resumen = document.createElement('p');
        resumen.className = 'muted resumen';
        resumen.dataset['searchResumen'] = '';
        resumen.textContent = buildHeaderResumen();

        head.append(nav, prog, title, resumen);

        const body = document.createElement('div');
        body.className = 'pbody';
        const stepWrap = document.createElement('div');
        stepWrap.className = anim === 'f' ? 'pstep sf' : anim === 'b' ? 'pstep sb' : 'pstep';
        anim = '';

        if (step === 1) renderStep1(stepWrap);
        else if (step === 2) renderStep2(stepWrap);
        else renderStep3(stepWrap);

        body.append(stepWrap);
        modal.append(head, body);
        overlayHost.replaceChildren(scrim, modal);
    }

    ctaBtn.addEventListener('click', () => {
        if (destroyed) return;
        open = true;
        step = 1;
        anim = 'p';
        void loadStep1Data();
    });

    if (typeof document.addEventListener === 'function') {
        document.addEventListener('keydown', onKeyDown);
    }

    return {
        close,
        destroy: () => {
            if (destroyed) return;
            destroyed = true;
            close();
            if (typeof document.removeEventListener === 'function') {
                document.removeEventListener('keydown', onKeyDown);
            }
        },
    };
}
