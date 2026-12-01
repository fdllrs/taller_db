import {ApiRequestError, type ApiClient} from './api.js';
import {formatDuracion, formatFechaLarga, formatRango} from './format.js';

export type BookingSheetCourtOption = {
    readonly cancha: number;
    readonly nombre: string;
};

export type BookingSheetRequest = {
    readonly club: string;
    readonly nombreClub: string;
    readonly cancha: number;
    readonly nombreCancha: string;
    readonly fecha: string;
    readonly horaInicio: string;
    readonly bloques: number;
    readonly freeCanchas?: readonly BookingSheetCourtOption[];
};

export type ConfirmedReservation = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
    readonly nombreClub: string;
    readonly nombreCancha: string;
    readonly bloques: number;
};

export type BookingSheetCloseResult = {
    readonly reserved: boolean;
    readonly openedPartida: boolean;
};

export type BookingSheetOptions = {
    readonly api: ApiClient;
    readonly request: BookingSheetRequest;
    readonly onReserved?: (reservation: ConfirmedReservation) => void;
    readonly onOpenPartida?: (reservation: ConfirmedReservation) => Promise<void> | void;
    readonly onClose: (result: BookingSheetCloseResult) => void;
};

export type BookingSheetController = {
    readonly close: () => void;
};

type SheetStep = 'confirmar' | 'hecha' | 'partida';

export function openBookingSheet(
    overlayRoot: HTMLElement,
    options: BookingSheetOptions,
): BookingSheetController {
    const {api, request, onReserved, onOpenPartida, onClose} = options;
    const courtOptions: readonly BookingSheetCourtOption[] =
        request.freeCanchas && request.freeCanchas.length > 0
            ? request.freeCanchas
            : [{cancha: request.cancha, nombre: request.nombreCancha}];

    let selectedCourt: BookingSheetCourtOption =
        courtOptions.find(c => c.cancha === request.cancha) ?? courtOptions[0]!;
    let step: SheetStep = 'confirmar';
    let busy = false;
    let errorMessage = '';
    let closed = false;
    let animateOpen = true;
    let confirmed: ConfirmedReservation | null = null;

    function errorText(error: unknown): string {
        if (error instanceof ApiRequestError) return error.message;
        return 'No se pudo completar la operación. Volvé a intentar.';
    }

    function onKeyDown(event: KeyboardEvent): void {
        if (event.key === 'Escape' && !busy) {
            close();
        }
    }

    function close(): void {
        if (closed) return;
        closed = true;
        if (typeof document.removeEventListener === 'function') {
            document.removeEventListener('keydown', onKeyDown);
        }
        overlayRoot.replaceChildren();
        onClose({
            reserved: step !== 'confirmar',
            openedPartida: step === 'partida',
        });
    }

    function buildSummaryList(allowCourtSwitch: boolean): HTMLDListElement {
        const dl = document.createElement('dl');

        const addRow = (label: string, value: string | HTMLElement) => {
            const dt = document.createElement('dt');
            dt.textContent = label;
            const dd = document.createElement('dd');
            if (typeof value === 'string') dd.textContent = value;
            else dd.append(value);
            dl.append(dt, dd);
        };

        addRow('Club', request.nombreClub);
        if (allowCourtSwitch && courtOptions.length > 1) {
            const seg = document.createElement('span');
            seg.className = 'seg-c';
            for (const court of courtOptions) {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = court.cancha === selectedCourt.cancha ? 'chip on' : 'chip';
                chip.dataset['sheetCancha'] = String(court.cancha);
                chip.disabled = busy;
                chip.textContent = court.nombre;
                chip.addEventListener('click', () => {
                    selectedCourt = court;
                    errorMessage = '';
                    render();
                });
                seg.append(chip);
            }
            addRow('Cancha', seg);
        } else {
            addRow('Cancha', selectedCourt.nombre);
        }
        addRow('Fecha', formatFechaLarga(request.fecha));
        addRow('Horario', formatRango(request.horaInicio, request.bloques));
        addRow('Duración', formatDuracion(request.bloques));

        return dl;
    }

    function render(): void {
        if (closed) return;

        const scrim = document.createElement('div');
        scrim.className = 'scrim';
        scrim.dataset['sheetScrim'] = '';
        scrim.addEventListener('click', event => {
            if (event.target === scrim && !busy) close();
        });

        const sheet = document.createElement('section');
        sheet.className = animateOpen ? 'sheet in' : 'sheet';
        animateOpen = false;
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.dataset['bookingSheet'] = step;

        const heading = document.createElement('h2');
        const errEl = document.createElement('p');
        errEl.className = 'err';
        errEl.setAttribute('role', 'alert');
        errEl.dataset['sheetError'] = '';
        errEl.hidden = errorMessage === '';
        errEl.textContent = errorMessage;

        if (step === 'confirmar') {
            heading.textContent = 'Confirmá tu Reserva';
            const summary = buildSummaryList(true);

            const row = document.createElement('div');
            row.className = 'row';

            const backBtn = document.createElement('button');
            backBtn.type = 'button';
            backBtn.className = 'btn sec';
            backBtn.dataset['sheetClose'] = '';
            backBtn.disabled = busy;
            backBtn.textContent = 'Volver';
            backBtn.addEventListener('click', close);

            const confirmBtn = document.createElement('button');
            confirmBtn.type = 'button';
            confirmBtn.className = 'btn go';
            confirmBtn.dataset['sheetConfirm'] = '';
            confirmBtn.disabled = busy;
            confirmBtn.textContent = busy ? 'Reservando…' : 'Reservar';
            confirmBtn.addEventListener('click', () => {
                if (busy) return;
                busy = true;
                errorMessage = '';
                render();
                void api
                    .callProcedure<{
                        readonly club: string;
                        readonly cancha: number;
                        readonly fecha: string;
                        readonly hora_inicio: string;
                    }>('reservar', {
                        club: request.club,
                        cancha: selectedCourt.cancha,
                        fecha: request.fecha,
                        hora_inicio: request.horaInicio,
                        bloques: request.bloques,
                    })
                    .then(created => {
                        if (closed) return;
                        busy = false;
                        confirmed = {
                            club: created.club,
                            cancha: created.cancha,
                            fecha: created.fecha,
                            hora_inicio: created.hora_inicio,
                            nombreClub: request.nombreClub,
                            nombreCancha: selectedCourt.nombre,
                            bloques: request.bloques,
                        };
                        step = 'hecha';
                        onReserved?.(confirmed);
                        render();
                    })
                    .catch((error: unknown) => {
                        if (closed) return;
                        busy = false;
                        errorMessage = errorText(error);
                        render();
                    });
            });

            row.append(backBtn, confirmBtn);
            sheet.append(heading, summary, errEl, row);
        } else if (step === 'hecha') {
            heading.textContent = 'Reserva confirmada';
            const summary = buildSummaryList(false);

            const note = document.createElement('p');
            note.className = 'muted';
            note.textContent = onOpenPartida
                ? 'Abrí una Partida y se suman otros 3 Jugadores.'
                : 'Podés verla o cancelarla en Mis reservas.';

            sheet.append(heading, summary, note, errEl);

            if (onOpenPartida && confirmed) {
                const openBtn = document.createElement('button');
                openBtn.type = 'button';
                openBtn.className = 'btn go full';
                openBtn.dataset['sheetOpenPartida'] = '';
                openBtn.disabled = busy;
                openBtn.textContent = busy ? 'Abriendo Partida…' : 'Abrir Partida';
                openBtn.addEventListener('click', () => {
                    if (busy || !confirmed) return;
                    busy = true;
                    errorMessage = '';
                    render();
                    void Promise.resolve(onOpenPartida(confirmed))
                        .then(() => {
                            if (closed) return;
                            busy = false;
                            step = 'partida';
                            render();
                        })
                        .catch((error: unknown) => {
                            if (closed) return;
                            busy = false;
                            errorMessage = errorText(error);
                            render();
                        });
                });
                sheet.append(openBtn);
            }

            const doneBtn = document.createElement('button');
            doneBtn.type = 'button';
            doneBtn.className = onOpenPartida ? 'btn sec full' : 'btn go full';
            doneBtn.dataset['sheetDone'] = '';
            doneBtn.disabled = busy;
            doneBtn.textContent = 'Listo';
            doneBtn.addEventListener('click', close);
            sheet.append(doneBtn);
        } else {
            heading.textContent = 'Partida abierta';
            const summary = buildSummaryList(false);

            const note = document.createElement('p');
            note.className = 'muted';
            note.textContent = 'Ya la ven los otros Jugadores en Partidas. Falta sumar 3.';

            const doneBtn = document.createElement('button');
            doneBtn.type = 'button';
            doneBtn.className = 'btn go full';
            doneBtn.dataset['sheetDone'] = '';
            doneBtn.textContent = 'Listo';
            doneBtn.addEventListener('click', close);

            sheet.append(heading, summary, note, doneBtn);
        }

        overlayRoot.replaceChildren(scrim, sheet);
    }

    if (typeof document.addEventListener === 'function') {
        document.addEventListener('keydown', onKeyDown);
    }
    render();
    return {close};
}
