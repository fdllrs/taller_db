import {ApiRequestError, type ApiClient} from './api.js';
import type {AgendaInteractionHooks, SlotPointerContext} from './agenda.js';
import {
    BLOCK_HEIGHT_PX,
    blockIndexToTime,
    formatDuracion,
    isRangeFree,
    reservationDisplayName,
    sameReservationKey,
    timeToBlockIndex,
    type AgendaReserva,
} from './format.js';

type CreatePopState = {
    readonly kind: 'nueva';
    readonly club: string;
    readonly fecha: string;
    readonly cancha: number;
    ini: number;
    fin: number;
    readonly openIdx: number;
    readonly closeIdx: number;
    aNombreDe: string;
    msg: string;
    busy: boolean;
    readonly rerender: () => void;
    readonly reload: () => Promise<void>;
};

type EditPopState = {
    readonly kind: 'editar';
    readonly reserva: AgendaReserva;
    readonly cancha: number;
    ini: number;
    fin: number;
    readonly openIdx: number;
    readonly closeIdx: number;
    msg: string;
    busy: boolean;
    readonly rerender: () => void;
    readonly reload: () => Promise<void>;
};

type PopState = CreatePopState | EditPopState;

type DragState = {
    readonly ctx: SlotPointerContext;
    readonly cancha: number;
    readonly a: number;
    b: number;
};

function errorText(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudo completar la operación. Volvé a intentar.';
}

function isSingleBlockFree(
    reservas: readonly AgendaReserva[],
    cancha: number,
    blockIdx: number,
    bounds: {readonly openIdx: number; readonly closeIdx: number; readonly afterHora?: string | undefined},
): boolean {
    if (blockIdx < bounds.openIdx || blockIdx >= bounds.closeIdx) return false;
    if (bounds.afterHora !== undefined && blockIndexToTime(blockIdx) <= bounds.afterHora) return false;
    for (const r of reservas) {
        if (r.cancha !== cancha) continue;
        const rStart = timeToBlockIndex(r.hora_inicio);
        const rEnd = timeToBlockIndex(r.hora_fin);
        if (blockIdx >= rStart && blockIdx < rEnd) return false;
    }
    return true;
}

function isSelectionRangeFree(
    reservas: readonly AgendaReserva[],
    cancha: number,
    lo: number,
    hi: number,
    bounds: {readonly openIdx: number; readonly closeIdx: number; readonly afterHora?: string | undefined},
): boolean {
    if (lo === hi) return isSingleBlockFree(reservas, cancha, lo, bounds);
    return isRangeFree(reservas, cancha, lo, hi + 1, bounds);
}

export function createAgendaEditHooks(api: ApiClient): AgendaInteractionHooks {
    let drag: DragState | null = null;
    let pop: PopState | null = null;
    let focusInputOnRender = false;
    let listenersAttached = false;

    function paintDrag(state: DragState | null, columnElements?: ReadonlyMap<number, HTMLElement>): void {
        const cols = state?.ctx.columnElements ?? columnElements;
        if (!cols) return;
        const lo = state ? Math.min(state.a, state.b) : 0;
        const hi = state ? Math.max(state.a, state.b) : 0;
        for (const [colCancha, colEl] of cols) {
            for (const child of Array.from(colEl.children)) {
                const slot = child as HTMLElement;
                if (!slot.classList?.contains('e-slot')) continue;
                const b = Number(slot.dataset['b']);
                const active = state !== null && colCancha === state.cancha && b >= lo && b <= hi;
                slot.classList.toggle('sel', active);
            }
        }
    }

    function detachDragListeners(): void {
        if (!listenersAttached || typeof document === 'undefined' || typeof document.removeEventListener !== 'function') {
            listenersAttached = false;
            return;
        }
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('pointercancel', onPointerCancel);
        listenersAttached = false;
    }

    function attachDragListeners(): void {
        if (listenersAttached || typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
            return;
        }
        document.addEventListener('pointermove', onPointerMove);
        document.addEventListener('pointerup', onPointerUp);
        document.addEventListener('pointercancel', onPointerCancel);
        listenersAttached = true;
    }

    function onPointerMove(event: PointerEvent): void {
        if (drag === null || typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') {
            return;
        }
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const slot = hit?.closest?.<HTMLElement>('.e-slot');
        if (!slot || Number(slot.dataset['cancha']) !== drag.cancha) return;
        const nb = Number(slot.dataset['b']);
        if (!Number.isInteger(nb)) return;
        const lo = Math.min(drag.a, nb);
        const hi = Math.max(drag.a, nb);
        if (isSelectionRangeFree(drag.ctx.data.reservas, drag.cancha, lo, hi, {
            openIdx: drag.ctx.openIdx,
            closeIdx: drag.ctx.closeIdx,
            afterHora: drag.ctx.afterHora,
        })) {
            drag.b = nb;
            paintDrag(drag);
        }
    }

    function finishDrag(cancelled: boolean): void {
        if (drag === null) return;
        const current = drag;
        drag = null;
        detachDragListeners();
        paintDrag(null, current.ctx.columnElements);
        if (cancelled) return;

        const lo = Math.min(current.a, current.b);
        const hi = Math.max(current.a, current.b);
        if (lo === hi) {
            current.ctx.openNewModal?.(current.cancha, lo);
            return;
        }
        if (current.ctx.club === undefined || current.ctx.fecha === undefined) return;
        pop = {
            kind: 'nueva',
            club: current.ctx.club,
            fecha: current.ctx.fecha,
            cancha: current.cancha,
            ini: lo,
            fin: hi + 1,
            openIdx: current.ctx.openIdx,
            closeIdx: current.ctx.closeIdx,
            aNombreDe: '',
            msg: '',
            busy: false,
            rerender: current.ctx.rerender ?? (() => {}),
            reload: current.ctx.reload,
        };
        focusInputOnRender = true;
        pop.rerender();
    }

    function onPointerUp(): void {
        finishDrag(false);
    }

    function onPointerCancel(): void {
        finishDrag(true);
    }

    function runPopoverAction(p: PopState, call: () => Promise<unknown>): void {
        if (p.busy) return;
        p.busy = true;
        p.msg = '';
        p.rerender();
        void call()
            .then(() => {
                pop = null;
                return p.reload();
            })
            .catch((error: unknown) => {
                p.busy = false;
                p.msg = errorText(error);
                p.rerender();
            });
    }

    function buildStepper(
        p: PopState,
        kind: 'ini' | 'fin',
        label: string,
        valueIdx: number,
        minIdx: number,
        maxIdx: number,
    ): HTMLElement {
        const step = document.createElement('div');
        step.className = 'e-step';

        const lbl = document.createElement('span');
        lbl.textContent = label;

        const minus = document.createElement('button');
        minus.type = 'button';
        minus.dataset['step'] = `${kind}:-1`;
        minus.setAttribute('aria-label', `${label} antes`);
        minus.disabled = p.busy || (kind === 'ini' ? valueIdx <= minIdx : p.fin - p.ini <= 2);
        minus.textContent = '−';
        minus.addEventListener('click', () => {
            if (p.busy) return;
            if (kind === 'ini') {
                const next = p.ini - 1;
                if (next >= minIdx && p.fin - next >= 2) p.ini = next;
            } else {
                const next = p.fin - 1;
                if (next - p.ini >= 2) p.fin = next;
            }
            p.msg = '';
            p.rerender();
        });

        const val = document.createElement('b');
        val.dataset['stepValue'] = kind;
        val.textContent = blockIndexToTime(valueIdx);

        const plus = document.createElement('button');
        plus.type = 'button';
        plus.dataset['step'] = `${kind}:1`;
        plus.setAttribute('aria-label', `${label} después`);
        plus.disabled = p.busy || (kind === 'ini' ? p.fin - p.ini <= 2 : valueIdx >= maxIdx);
        plus.textContent = '+';
        plus.addEventListener('click', () => {
            if (p.busy) return;
            if (kind === 'ini') {
                const next = p.ini + 1;
                if (p.fin - next >= 2) p.ini = next;
            } else {
                const next = p.fin + 1;
                if (next <= maxIdx && next - p.ini >= 2) p.fin = next;
            }
            p.msg = '';
            p.rerender();
        });

        step.append(lbl, minus, val, plus);
        return step;
    }

    return {
        onSlotPointerDown(ctx): boolean {
            if (pop?.busy) return true;
            if (pop !== null) {
                pop = null;
                ctx.rerender?.();
            }
            if (!ctx.isInWindow || !isSingleBlockFree(ctx.data.reservas, ctx.cancha, ctx.blockIdx, {
                openIdx: ctx.openIdx,
                closeIdx: ctx.closeIdx,
                afterHora: ctx.afterHora,
            })) {
                return false;
            }
            ctx.event.preventDefault();
            drag = {ctx, cancha: ctx.cancha, a: ctx.blockIdx, b: ctx.blockIdx};
            attachDragListeners();
            paintDrag(drag);
            return true;
        },

        onSelectReservation(ctx): boolean {
            finishDrag(true);
            pop = {
                kind: 'editar',
                reserva: ctx.reserva,
                cancha: ctx.reserva.cancha,
                ini: timeToBlockIndex(ctx.reserva.hora_inicio),
                fin: timeToBlockIndex(ctx.reserva.hora_fin),
                openIdx: ctx.openIdx,
                closeIdx: ctx.closeIdx,
                msg: '',
                busy: false,
                rerender: ctx.rerender,
                reload: ctx.reload,
            };
            focusInputOnRender = false;
            ctx.rerender();
            return true;
        },

        isEditingReservation(reserva): boolean {
            return pop?.kind === 'editar' && sameReservationKey(pop.reserva, reserva);
        },

        renderColumnOverlay(ctx): void {
            if (pop === null || pop.cancha !== ctx.cancha.cancha) return;
            const p = pop;
            const relStart = p.ini - ctx.openIdx;
            const relEnd = p.fin - ctx.openIdx;
            const totalBlocks = ctx.closeIdx - ctx.openIdx;

            const draft = document.createElement('div');
            draft.className = 'e-draft';
            draft.dataset['agendaDraft'] = '';
            draft.style.top = `${relStart * BLOCK_HEIGHT_PX}px`;
            draft.style.height = `${(p.fin - p.ini) * BLOCK_HEIGHT_PX - 4}px`;
            ctx.columnEl.append(draft);

            const form = document.createElement('form');
            form.className = 'e-pop';
            form.dataset['reservaPopover'] = '';
            form.setAttribute('role', 'dialog');
            if (relEnd > totalBlocks - 6) {
                form.style.bottom = `${(totalBlocks - relStart) * BLOCK_HEIGHT_PX + 6}px`;
            } else {
                form.style.top = `${relEnd * BLOCK_HEIGHT_PX + 6}px`;
            }

            const popHead = document.createElement('div');
            popHead.className = 'e-pop-h';
            const title = document.createElement('b');
            title.textContent = p.kind === 'nueva' ? 'Nueva reserva' : reservationDisplayName(p.reserva);
            const dur = document.createElement('span');
            dur.dataset['popDur'] = '';
            dur.textContent = formatDuracion(p.fin - p.ini);
            popHead.append(title, dur);

            const minIdx = Math.min(ctx.openIdx, p.ini);
            const maxIdx = Math.max(ctx.closeIdx, p.fin);
            const stepIni = buildStepper(p, 'ini', 'Inicio', p.ini, minIdx, maxIdx);
            const stepFin = buildStepper(p, 'fin', 'Fin', p.fin, minIdx, maxIdx);
            form.append(popHead, stepIni, stepFin);

            let nameInput: HTMLInputElement | null = null;
            if (p.kind === 'nueva') {
                nameInput = document.createElement('input');
                nameInput.name = 'a_nombre_de';
                nameInput.type = 'text';
                nameInput.autocomplete = 'off';
                nameInput.placeholder = 'A nombre de (opcional)';
                nameInput.value = p.aNombreDe;
                nameInput.disabled = p.busy;
                nameInput.addEventListener('input', () => {
                    p.aNombreDe = nameInput!.value;
                });
                form.append(nameInput);
            } else {
                const r = p.reserva;
                const titularMeta = document.createElement('p');
                titularMeta.className = 'e-pop-meta';
                titularMeta.textContent = r.a_nombre_de
                    ? `Cargada por ${r.titular} · A nombre de: ${r.a_nombre_de}`
                    : `Titular: ${r.titular}`;
                form.append(titularMeta);

                if (r.partida !== null) {
                    const partidaMeta = document.createElement('p');
                    partidaMeta.className = 'e-pop-meta';
                    partidaMeta.textContent = `Partida: ${r.partida.anotados}/4 anotados`;
                    form.append(partidaMeta);
                }
            }

            if (p.msg !== '') {
                const errEl = document.createElement('p');
                errEl.className = 'e-err';
                errEl.setAttribute('role', 'alert');
                errEl.dataset['popError'] = '';
                errEl.textContent = p.msg;
                form.append(errEl);
            }

            const row = document.createElement('div');
            row.className = 'e-row';
            if (p.kind === 'nueva') {
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'e-btn e-sec';
                closeBtn.dataset['popClose'] = '';
                closeBtn.disabled = p.busy;
                closeBtn.textContent = 'Cerrar';
                closeBtn.addEventListener('click', () => {
                    if (p.busy) return;
                    pop = null;
                    p.rerender();
                });

                const submitBtn = document.createElement('button');
                submitBtn.type = 'submit';
                submitBtn.className = 'e-btn e-go';
                submitBtn.dataset['popSubmit'] = '';
                submitBtn.disabled = p.busy;
                submitBtn.textContent = p.busy ? 'Reservando…' : 'Reservar';
                row.append(closeBtn, submitBtn);
            } else {
                const r = p.reserva;
                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.className = 'e-btn e-red';
                cancelBtn.dataset['popCancel'] = '';
                cancelBtn.disabled = p.busy;
                cancelBtn.textContent = p.busy ? 'Cancelando…' : 'Cancelar reserva';
                cancelBtn.addEventListener('click', () => {
                    runPopoverAction(p, () => api.callProcedure<Record<string, never>>('cancelar_reserva', {
                        club: r.club,
                        cancha: r.cancha,
                        fecha: r.fecha,
                        hora_inicio: r.hora_inicio,
                    }));
                });

                const saveBtn = document.createElement('button');
                saveBtn.type = 'submit';
                saveBtn.className = 'e-btn e-go';
                saveBtn.dataset['popSave'] = '';
                saveBtn.disabled = p.busy;
                saveBtn.textContent = p.busy ? 'Guardando…' : 'Guardar';
                row.append(cancelBtn, saveBtn);
            }

            form.addEventListener('submit', event => {
                event.preventDefault();
                if (p.kind === 'nueva') {
                    const trimmed = p.aNombreDe.trim();
                    runPopoverAction(p, () => api.callProcedure('reservar', {
                        club: p.club,
                        cancha: p.cancha,
                        fecha: p.fecha,
                        hora_inicio: blockIndexToTime(p.ini),
                        bloques: p.fin - p.ini,
                        ...(trimmed !== '' ? {a_nombre_de: trimmed} : {}),
                    }));
                    return;
                }

                const r = p.reserva;
                runPopoverAction(p, () => api.callProcedure('cambiar_horario_reserva', {
                    club: r.club,
                    cancha: r.cancha,
                    fecha: r.fecha,
                    hora_inicio: r.hora_inicio,
                    nuevo_inicio: blockIndexToTime(p.ini),
                    nuevo_fin: blockIndexToTime(p.fin),
                }));
            });

            form.append(row);
            ctx.columnEl.append(form);

            if (focusInputOnRender && nameInput !== null) {
                focusInputOnRender = false;
                nameInput.focus();
            }
        },

        onClose(): void {
            finishDrag(true);
            pop = null;
        },

        onEscape(): boolean {
            if (pop === null) return false;
            if (pop.busy) return true;
            const rerender = pop.rerender;
            pop = null;
            rerender();
            return true;
        },

        destroy(): void {
            finishDrag(true);
            pop = null;
            focusInputOnRender = false;
        },
    };
}
