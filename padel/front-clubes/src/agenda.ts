import {ApiRequestError} from './api.js';
import {
    addDays,
    BLOCK_HEIGHT_PX,
    blockIndexToTime,
    computeValidStartIndices,
    formatDuracion,
    formatFechaCorta,
    formatFechaLarga,
    isRangeFree,
    reservationDisplayName,
    sameReservationKey,
    timeToBlockIndex,
    type AgendaCancha,
    type AgendaReserva,
    type AgendaResult,
} from './format.js';
import {vistaHref} from './url-state.js';
import type {ClubViewContext, ClubViewDefinition} from './views.js';

export type SlotPointerContext = {
    readonly event: PointerEvent;
    readonly club?: string;
    readonly fecha?: string;
    readonly cancha: number;
    readonly blockIdx: number;
    readonly hora: string;
    readonly openIdx: number;
    readonly closeIdx: number;
    readonly afterHora: string | undefined;
    readonly isInWindow?: boolean;
    readonly data: AgendaResult;
    readonly columnElements: ReadonlyMap<number, HTMLElement>;
    readonly closePopovers: () => void;
    readonly rerender?: () => void;
    readonly reload: () => Promise<void>;
    readonly openNewModal?: (cancha: number, blockIdx: number) => void;
};

export type ReservationSelectContext = {
    readonly reserva: AgendaReserva;
    readonly openIdx: number;
    readonly closeIdx: number;
    readonly afterHora: string | undefined;
    readonly data: AgendaResult;
    readonly columnEl: HTMLElement;
    readonly rerender: () => void;
    readonly reload: () => Promise<void>;
    readonly close: () => void;
};

export type ColumnOverlayContext = {
    readonly cancha: AgendaCancha;
    readonly openIdx: number;
    readonly closeIdx: number;
    readonly data: AgendaResult;
    readonly columnEl: HTMLElement;
    readonly reload: () => Promise<void>;
};

export type AgendaInteractionHooks = {
    readonly onSlotPointerDown?: (ctx: SlotPointerContext) => boolean;
    readonly onSelectReservation?: (ctx: ReservationSelectContext) => boolean;
    readonly isEditingReservation?: (reserva: AgendaReserva) => boolean;
    readonly renderColumnOverlay?: (ctx: ColumnOverlayContext) => void;
    readonly onClose?: () => void;
    readonly onEscape?: () => boolean;
    readonly destroy?: () => void;
};

type NewModalState = {
    cancha: number;
    ini: number | null;
    dur: number;
    aNombreDe: string;
    msg: string;
    busy: boolean;
};

type SelectedReservaState = {
    reserva: AgendaReserva;
    msg: string;
    busy: boolean;
};

function errorText(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudo completar la operación. Volvé a intentar.';
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

export function createAgendaView(hooks: AgendaInteractionHooks = {}): ClubViewDefinition {
    return {
        id: 'agenda',
        label: 'Agenda',
        render(container: HTMLElement, context: ClubViewContext) {
            const controller = new AbortController();
            const {signal} = controller;
            const {api, activeClub, activeFecha, clock, createNav, navigate} = context;

            let agendaData: AgendaResult | null = null;
            let loadError = '';
            let modal: NewModalState | null = null;
            let selectedReserva: SelectedReservaState | null = null;
            let focusInputOnRender = false;
            const columnElements = new Map<number, HTMLElement>();

            const isInWindow = activeFecha >= clock.desde && activeFecha <= clock.hasta;
            const afterHora = activeFecha === clock.desde ? clock.horaActual : undefined;

            const modalOverlayHost = document.createElement('div');
            modalOverlayHost.dataset['agendaModalHost'] = '';

            function closeOverlays(): void {
                modal = null;
                selectedReserva = null;
                hooks.onClose?.();
                renderModal();
                renderGrid();
            }

            function onKeyDown(event: KeyboardEvent): void {
                if (event.key !== 'Escape') return;
                if (hooks.onEscape?.()) return;
                if (modal !== null || selectedReserva !== null) {
                    if (modal?.busy || selectedReserva?.busy) return;
                    closeOverlays();
                }
            }
            if (typeof document.addEventListener === 'function') {
                document.addEventListener('keydown', onKeyDown);
            }

            async function loadAgenda(): Promise<void> {
                loadError = '';
                renderShell();
                try {
                    const result = await api.callProcedure<AgendaResult>(
                        'agenda',
                        {club: activeClub.club, fecha: activeFecha},
                        signal,
                    );
                    if (signal.aborted) return;
                    agendaData = result;
                    selectedReserva = null;
                    hooks.onClose?.();
                    renderShell();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    loadError = errorText(error);
                    renderShell();
                }
            }

            function buildHeader(): HTMLElement {
                const head = document.createElement('header');
                head.className = 'e-head';

                const title = document.createElement('h1');
                title.dataset['agendaClub'] = activeClub.club;
                title.textContent = activeClub.nombre;

                const fechaSpan = document.createElement('span');
                fechaSpan.className = 'e-head-fecha';
                fechaSpan.dataset['agendaFecha'] = activeFecha;
                fechaSpan.textContent = formatFechaLarga(activeFecha);
                if (activeFecha === clock.desde) {
                    const hoyTag = document.createElement('em');
                    hoyTag.className = 'e-tag';
                    hoyTag.textContent = 'Hoy';
                    fechaSpan.append(hoyTag);
                }

                const dayNav = document.createElement('nav');
                dayNav.className = 'e-day-nav';
                dayNav.setAttribute('aria-label', 'Cambiar día');

                const prevFecha = addDays(activeFecha, -1);
                const nextFecha = addDays(activeFecha, 1);

                dayNav.append(
                    createNav({
                        href: vistaHref('agenda', {club: activeClub.club, fecha: prevFecha}),
                        label: `‹ ${formatFechaCorta(prevFecha)}`,
                        ariaLabel: `Día anterior: ${formatFechaLarga(prevFecha)}`,
                        className: 'e-nav-pill',
                        dataset: {dayPrev: prevFecha},
                        onNavigate: href => navigate(href),
                    }),
                    createNav({
                        href: vistaHref('agenda', {club: activeClub.club, fecha: clock.desde}),
                        label: `Hoy (${formatFechaCorta(clock.desde)})`,
                        ariaLabel: `Hoy: ${formatFechaLarga(clock.desde)}`,
                        active: activeFecha === clock.desde,
                        className: 'e-nav-pill',
                        dataset: {dayToday: clock.desde},
                        onNavigate: href => navigate(href),
                    }),
                    createNav({
                        href: vistaHref('agenda', {club: activeClub.club, fecha: nextFecha}),
                        label: `${formatFechaCorta(nextFecha)} ›`,
                        ariaLabel: `Día siguiente: ${formatFechaLarga(nextFecha)}`,
                        className: 'e-nav-pill',
                        dataset: {dayNext: nextFecha},
                        onNavigate: href => navigate(href),
                    }),
                );

                const hint = document.createElement('span');
                hint.className = 'e-hint';
                hint.textContent = 'Clic o arrastrá en un Bloque libre para reservar';

                head.append(title, fechaSpan, dayNav, hint);
                return head;
            }

            function renderReservationPopover(
                colEl: HTMLElement,
                reserva: AgendaReserva,
                openIdx: number,
                closeIdx: number,
            ): void {
                const startIdx = timeToBlockIndex(reserva.hora_inicio);
                const endIdx = timeToBlockIndex(reserva.hora_fin);
                const relStart = startIdx - openIdx;
                const relEnd = endIdx - openIdx;
                const totalBlocks = closeIdx - openIdx;

                const pop = document.createElement('div');
                pop.className = 'e-pop';
                pop.dataset['reservaPopover'] = '';
                pop.setAttribute('role', 'dialog');
                if (relEnd > totalBlocks - 6) {
                    pop.style.bottom = `${(totalBlocks - relStart) * BLOCK_HEIGHT_PX + 6}px`;
                } else {
                    pop.style.top = `${relEnd * BLOCK_HEIGHT_PX + 6}px`;
                }

                const popHead = document.createElement('div');
                popHead.className = 'e-pop-h';
                const popTitle = document.createElement('b');
                popTitle.textContent = reservationDisplayName(reserva);
                const popDur = document.createElement('span');
                popDur.textContent = formatDuracion(endIdx - startIdx);
                popHead.append(popTitle, popDur);

                const timeMeta = document.createElement('p');
                timeMeta.className = 'e-pop-meta';
                timeMeta.textContent = `${reserva.hora_inicio} – ${reserva.hora_fin}`;

                const titularMeta = document.createElement('p');
                titularMeta.className = 'e-pop-meta';
                titularMeta.textContent = reserva.a_nombre_de
                    ? `Cargada por ${reserva.titular} · A nombre de: ${reserva.a_nombre_de}`
                    : `Titular: ${reserva.titular}`;

                pop.append(popHead, timeMeta, titularMeta);

                if (reserva.partida !== null) {
                    const partidaMeta = document.createElement('p');
                    partidaMeta.className = 'e-pop-meta';
                    partidaMeta.textContent = `Partida: ${reserva.partida.anotados}/4 anotados`;
                    pop.append(partidaMeta);
                }

                const state = selectedReserva!;
                if (state.msg !== '') {
                    const errEl = document.createElement('p');
                    errEl.className = 'e-err';
                    errEl.setAttribute('role', 'alert');
                    errEl.dataset['popError'] = '';
                    errEl.textContent = state.msg;
                    pop.append(errEl);
                }

                const row = document.createElement('div');
                row.className = 'e-row';

                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'e-btn e-sec';
                closeBtn.dataset['popClose'] = '';
                closeBtn.disabled = state.busy;
                closeBtn.textContent = 'Cerrar';
                closeBtn.addEventListener('click', () => {
                    selectedReserva = null;
                    renderGrid();
                });

                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.className = 'e-btn e-red';
                cancelBtn.dataset['popCancel'] = '';
                cancelBtn.disabled = state.busy;
                cancelBtn.textContent = state.busy ? 'Cancelando…' : 'Cancelar reserva';
                cancelBtn.addEventListener('click', () => {
                    if (state.busy) return;
                    state.busy = true;
                    state.msg = '';
                    renderGrid();
                    void api
                        .callProcedure<Record<string, never>>('cancelar_reserva', {
                            club: reserva.club,
                            cancha: reserva.cancha,
                            fecha: reserva.fecha,
                            hora_inicio: reserva.hora_inicio,
                        })
                        .then(() => loadAgenda())
                        .catch((error: unknown) => {
                            if (signal.aborted) return;
                            state.busy = false;
                            state.msg = errorText(error);
                            renderGrid();
                        });
                });

                row.append(closeBtn, cancelBtn);
                pop.append(row);
                colEl.append(pop);
            }

            function renderGrid(): void {
                const gridHost = container.querySelector<HTMLElement>('[data-agenda-grid-host]');
                if (!gridHost) return;
                gridHost.replaceChildren();
                columnElements.clear();

                if (loadError !== '') {
                    const err = document.createElement('p');
                    err.className = 'e-err';
                    err.dataset['agendaError'] = '';
                    err.textContent = loadError;
                    gridHost.append(err);
                    return;
                }

                if (agendaData === null) {
                    const loading = document.createElement('p');
                    loading.className = 'e-pop-meta';
                    loading.textContent = 'Cargando agenda...';
                    gridHost.append(loading);
                    return;
                }

                const data = agendaData;
                if (data.horario === null) {
                    const closed = document.createElement('section');
                    closed.className = 'e-empty-card';
                    closed.dataset['agendaClosed'] = '';
                    const h2 = document.createElement('h2');
                    h2.textContent = 'Cerrado este día';
                    const p = document.createElement('p');
                    p.textContent = 'Este Club no tiene Horario configurado para este día de la semana.';
                    closed.append(h2, p);
                    gridHost.append(closed);
                    return;
                }

                if (data.canchas.length === 0) {
                    const empty = document.createElement('section');
                    empty.className = 'e-empty-card';
                    empty.dataset['agendaNoCourts'] = '';
                    const h2 = document.createElement('h2');
                    h2.textContent = 'Sin Canchas';
                    const p = document.createElement('p');
                    p.textContent = 'Este Club todavía no tiene Canchas cargadas.';
                    empty.append(h2, p);
                    gridHost.append(empty);
                    return;
                }

                const openIdx = timeToBlockIndex(data.horario.apertura);
                const closeIdx = timeToBlockIndex(data.horario.cierre);
                const totalBlocks = closeIdx - openIdx;

                function openNewModal(cancha: number, blockIdx: number): void {
                    selectedReserva = null;
                    hooks.onClose?.();
                    const defaultDur = 2;
                    const canStartDefault = isInWindow && isRangeFree(
                        data.reservas,
                        cancha,
                        blockIdx,
                        blockIdx + defaultDur,
                        {openIdx, closeIdx, afterHora},
                    );
                    modal = {
                        cancha,
                        ini: canStartDefault ? blockIdx : null,
                        dur: defaultDur,
                        aNombreDe: '',
                        msg: '',
                        busy: false,
                    };
                    focusInputOnRender = true;
                    renderGrid();
                    renderModal();
                }

                const wrap = document.createElement('div');
                wrap.className = 'e-grid-wrap';
                wrap.style.setProperty('--canchas', String(data.canchas.length));

                const heads = document.createElement('div');
                heads.className = 'e-heads';
                heads.append(document.createElement('div'));
                for (const c of data.canchas) {
                    const ch = document.createElement('div');
                    ch.dataset['canchaHeader'] = String(c.cancha);
                    ch.textContent = c.nombre;
                    heads.append(ch);
                }

                const body = document.createElement('div');
                body.className = 'e-body';

                const gutter = document.createElement('div');
                gutter.className = 'e-gutter';
                for (let idx = openIdx; idx < closeIdx; idx++) {
                    const t = document.createElement('div');
                    t.className = 'e-t';
                    t.textContent = idx % 2 === 0 ? blockIndexToTime(idx) : '';
                    gutter.append(t);
                }
                body.append(gutter);

                for (const c of data.canchas) {
                    const col = document.createElement('div');
                    col.className = 'e-col';
                    col.dataset['canchaCol'] = String(c.cancha);
                    columnElements.set(c.cancha, col);

                    for (let idx = openIdx; idx < closeIdx; idx++) {
                        const hora = blockIndexToTime(idx);
                        const slot = document.createElement('div');
                        const isHour = idx % 2 === 0;
                        const isPast = !isInWindow || (afterHora !== undefined && hora <= afterHora);
                        slot.className = `e-slot${isHour ? ' hr' : ''}${isPast ? ' past' : ''}`;
                        slot.dataset['cancha'] = String(c.cancha);
                        slot.dataset['b'] = String(idx);
                        slot.dataset['hora'] = hora;
                        slot.addEventListener('pointerdown', event => {
                            if (event.pointerType === 'mouse' && event.button !== 0) return;
                            if (hooks.onSlotPointerDown?.({
                                event,
                                club: activeClub.club,
                                fecha: activeFecha,
                                cancha: c.cancha,
                                blockIdx: idx,
                                hora,
                                openIdx,
                                closeIdx,
                                afterHora,
                                isInWindow,
                                data,
                                columnElements,
                                closePopovers: closeOverlays,
                                rerender: renderGrid,
                                reload: loadAgenda,
                                openNewModal,
                            })) {
                                return;
                            }
                            openNewModal(c.cancha, idx);
                        });
                        col.append(slot);
                    }

                    const canchaReservas = data.reservas.filter(r => r.cancha === c.cancha);
                    for (const reserva of canchaReservas) {
                        const rStart = timeToBlockIndex(reserva.hora_inicio);
                        const rEnd = timeToBlockIndex(reserva.hora_fin);
                        const relStart = rStart - openIdx;
                        const span = rEnd - rStart;
                        const isSelected = (selectedReserva !== null
                            && sameReservationKey(selectedReserva.reserva, reserva))
                            || (hooks.isEditingReservation?.(reserva) ?? false);

                        const btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = `e-res${isSelected ? ' editing' : ''}`;
                        btn.dataset['resCancha'] = String(reserva.cancha);
                        btn.dataset['resInicio'] = reserva.hora_inicio;
                        btn.style.top = `${relStart * BLOCK_HEIGHT_PX}px`;
                        btn.style.height = `${span * BLOCK_HEIGHT_PX - 4}px`;

                        const top = document.createElement('div');
                        top.className = 'e-res-top';
                        const nameEl = document.createElement('b');
                        nameEl.textContent = reservationDisplayName(reserva);
                        top.append(nameEl);

                        if (reserva.partida !== null) {
                            const pill = document.createElement('span');
                            pill.className = 'e-partida-pill';
                            pill.dataset['resPartida'] = '';
                            pill.textContent = `${reserva.partida.anotados}/4`;
                            top.append(pill);
                        }

                        const rangeEl = document.createElement('span');
                        rangeEl.textContent = `${reserva.hora_inicio}–${reserva.hora_fin}`;
                        btn.append(top, rangeEl);

                        btn.addEventListener('click', () => {
                            modal = null;
                            renderModal();
                            if (hooks.onSelectReservation?.({
                                reserva,
                                openIdx,
                                closeIdx,
                                afterHora,
                                data,
                                columnEl: col,
                                rerender: renderGrid,
                                reload: loadAgenda,
                                close: closeOverlays,
                            })) {
                                return;
                            }
                            selectedReserva = {reserva, msg: '', busy: false};
                            renderGrid();
                        });

                        col.append(btn);
                    }

                    if (selectedReserva !== null && selectedReserva.reserva.cancha === c.cancha) {
                        renderReservationPopover(col, selectedReserva.reserva, openIdx, closeIdx);
                    }

                    hooks.renderColumnOverlay?.({
                        cancha: c,
                        openIdx,
                        closeIdx,
                        data,
                        columnEl: col,
                        reload: loadAgenda,
                    });

                    // Ensure min height matches totalBlocks * BLOCK_HEIGHT_PX.
                    col.style.minHeight = `${totalBlocks * BLOCK_HEIGHT_PX}px`;
                    body.append(col);
                }

                wrap.append(heads, body);
                gridHost.append(wrap);
            }

            function renderModal(): void {
                modalOverlayHost.replaceChildren();
                if (modal === null || agendaData === null || agendaData.horario === null) return;
                const data = agendaData;
                const horario = agendaData.horario;
                const m = modal;
                const openIdx = timeToBlockIndex(horario.apertura);
                const closeIdx = timeToBlockIndex(horario.cierre);
                const maxDur = Math.max(2, closeIdx - openIdx);

                const scrim = document.createElement('div');
                scrim.className = 'e-scrim';
                scrim.dataset['modalScrim'] = '';
                scrim.addEventListener('click', event => {
                    if (event.target === scrim && !m.busy) {
                        modal = null;
                        renderModal();
                    }
                });

                const form = document.createElement('form');
                form.className = 'e-modal';
                form.setAttribute('role', 'dialog');
                form.setAttribute('aria-modal', 'true');
                form.dataset['reservaModal'] = '';

                const h2 = document.createElement('h2');
                h2.textContent = 'Nueva reserva';

                const canchaLabel = document.createElement('div');
                canchaLabel.className = 'e-label';
                canchaLabel.textContent = 'Cancha';

                const pills = document.createElement('div');
                pills.className = 'e-pills';
                for (const c of data.canchas) {
                    const pill = document.createElement('button');
                    pill.type = 'button';
                    pill.className = `e-pill${m.cancha === c.cancha ? ' on' : ''}`;
                    pill.dataset['modalCancha'] = String(c.cancha);
                    pill.disabled = m.busy;
                    pill.textContent = c.nombre;
                    pill.addEventListener('click', () => {
                        m.cancha = c.cancha;
                        m.msg = '';
                        if (m.ini !== null && (!isInWindow || !isRangeFree(
                            data.reservas,
                            m.cancha,
                            m.ini,
                            m.ini + m.dur,
                            {openIdx, closeIdx, afterHora},
                        ))) {
                            m.ini = null;
                        }
                        renderModal();
                    });
                    pills.append(pill);
                }

                const durLabel = document.createElement('div');
                durLabel.className = 'e-label';
                durLabel.textContent = 'Duración';

                const durBox = document.createElement('div');
                durBox.className = 'e-dur';
                const durMinus = document.createElement('button');
                durMinus.type = 'button';
                durMinus.dataset['modalDur'] = '-1';
                durMinus.setAttribute('aria-label', 'Menos');
                durMinus.disabled = m.busy || m.dur <= 2;
                durMinus.textContent = '−';
                durMinus.addEventListener('click', () => {
                    m.dur = Math.max(2, m.dur - 1);
                    m.msg = '';
                    renderModal();
                });

                const durVal = document.createElement('b');
                durVal.dataset['modalDurText'] = '';
                durVal.textContent = formatDuracion(m.dur);

                const durPlus = document.createElement('button');
                durPlus.type = 'button';
                durPlus.dataset['modalDur'] = '1';
                durPlus.setAttribute('aria-label', 'Más');
                durPlus.disabled = m.busy || m.dur >= maxDur;
                durPlus.textContent = '+';
                durPlus.addEventListener('click', () => {
                    m.dur = Math.min(maxDur, m.dur + 1);
                    m.msg = '';
                    if (m.ini !== null && (!isInWindow || !isRangeFree(
                        data.reservas,
                        m.cancha,
                        m.ini,
                        m.ini + m.dur,
                        {openIdx, closeIdx, afterHora},
                    ))) {
                        m.ini = null;
                    }
                    renderModal();
                });
                durBox.append(durMinus, durVal, durPlus);

                const chipsLabel = document.createElement('div');
                chipsLabel.className = 'e-label';
                chipsLabel.textContent = 'Hora de inicio ';
                const chipsHint = document.createElement('small');
                chipsHint.textContent = '(en verde, lo libre)';
                chipsLabel.append(chipsHint);

                const validStarts = isInWindow
                    ? new Set(computeValidStartIndices(data.reservas, m.cancha, m.dur, {openIdx, closeIdx, afterHora}))
                    : new Set<number>();

                const chips = document.createElement('div');
                chips.className = 'e-chips';
                for (let idx = openIdx; idx < closeIdx; idx++) {
                    const hora = blockIndexToTime(idx);
                    const ok = validStarts.has(idx);
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = `e-chip${ok ? ' free' : ''}${m.ini === idx ? ' on' : ''}`;
                    chip.dataset['modalHora'] = hora;
                    chip.disabled = m.busy || !ok;
                    chip.textContent = hora;
                    if (ok) {
                        chip.addEventListener('click', () => {
                            m.ini = idx;
                            m.msg = '';
                            renderModal();
                        });
                    }
                    chips.append(chip);
                }

                const nameLabel = document.createElement('label');
                nameLabel.className = 'e-label';
                nameLabel.setAttribute('for', 'agenda-a-nombre-de');
                nameLabel.textContent = 'A nombre de (opcional)';

                const nameInput = document.createElement('input');
                nameInput.id = 'agenda-a-nombre-de';
                nameInput.name = 'a_nombre_de';
                nameInput.type = 'text';
                nameInput.autocomplete = 'off';
                nameInput.placeholder = 'Dejá vacío para usar tu usuario';
                nameInput.value = m.aNombreDe;
                nameInput.disabled = m.busy;
                nameInput.addEventListener('input', () => {
                    m.aNombreDe = nameInput.value;
                });

                form.append(h2, canchaLabel, pills, durLabel, durBox, chipsLabel, chips, nameLabel, nameInput);

                if (m.msg !== '') {
                    const errEl = document.createElement('p');
                    errEl.className = 'e-err';
                    errEl.setAttribute('role', 'alert');
                    errEl.dataset['modalError'] = '';
                    errEl.textContent = m.msg;
                    form.append(errEl);
                }

                const row = document.createElement('div');
                row.className = 'e-row e-end';

                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'e-btn e-sec';
                closeBtn.dataset['modalClose'] = '';
                closeBtn.disabled = m.busy;
                closeBtn.textContent = 'Cerrar';
                closeBtn.addEventListener('click', () => {
                    modal = null;
                    renderModal();
                });

                const submitBtn = document.createElement('button');
                submitBtn.type = 'submit';
                submitBtn.className = 'e-btn e-go';
                submitBtn.dataset['modalSubmit'] = '';
                submitBtn.disabled = m.busy;
                submitBtn.textContent = m.busy ? 'Reservando…' : 'Reservar';

                row.append(closeBtn, submitBtn);
                form.append(row);

                form.addEventListener('submit', event => {
                    event.preventDefault();
                    if (m.busy) return;
                    if (m.ini === null) {
                        m.msg = 'Elegí una hora de inicio.';
                        renderModal();
                        return;
                    }
                    const horaInicio = blockIndexToTime(m.ini);
                    const trimmedName = m.aNombreDe.trim();
                    m.busy = true;
                    m.msg = '';
                    renderModal();

                    void api
                        .callProcedure('reservar', {
                            club: activeClub.club,
                            cancha: m.cancha,
                            fecha: activeFecha,
                            hora_inicio: horaInicio,
                            bloques: m.dur,
                            ...(trimmedName !== '' ? {a_nombre_de: trimmedName} : {}),
                        })
                        .then(() => {
                            if (signal.aborted) return;
                            modal = null;
                            renderModal();
                            return loadAgenda();
                        })
                        .catch((error: unknown) => {
                            if (signal.aborted) return;
                            m.busy = false;
                            m.msg = errorText(error);
                            renderModal();
                        });
                });

                scrim.append(form);
                modalOverlayHost.append(scrim);
                if (focusInputOnRender) {
                    focusInputOnRender = false;
                    nameInput.focus();
                }
            }

            function renderShell(): void {
                const y = typeof window !== 'undefined' && typeof window.scrollY === 'number' ? window.scrollY : 0;
                const app = document.createElement('div');
                app.className = 'e-app';
                app.dataset['vistaPanel'] = 'agenda';

                const head = buildHeader();
                const gridHost = document.createElement('div');
                gridHost.dataset['agendaGridHost'] = '';

                app.append(head, gridHost);
                container.replaceChildren(app, modalOverlayHost);
                renderGrid();
                renderModal();
                if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
                    window.scrollTo(0, y);
                }
            }

            void loadAgenda();

            return () => {
                controller.abort();
                hooks.destroy?.();
                if (typeof document.removeEventListener === 'function') {
                    document.removeEventListener('keydown', onKeyDown);
                }
            };
        },
    };
}
