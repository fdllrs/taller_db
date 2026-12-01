import {ApiRequestError} from './api.js';
import {
    DIAS_SEMANA,
    HORA_BLOQUE_OPTIONS,
    weekDatesFor,
    type AgendaCancha,
    type AgendaHorario,
    type AgendaResult,
} from './format.js';
import type {ClubViewContext, ClubViewDefinition} from './views.js';

export const CONFIG_VISTA_ID = 'config';

type CanchaRowState = {
    readonly cancha: number;
    savedNombre: string;
    draftNombre: string;
    busy: boolean;
    error: string;
    saved: boolean;
};

type NewCanchaState = {
    draftNum: string;
    draftNombre: string;
    busy: boolean;
    error: string;
    saved: boolean;
};

type HorarioRowState = {
    readonly diaSemana: number;
    readonly label: string;
    savedHorario: AgendaHorario | null;
    draftApertura: string;
    draftCierre: string;
    busy: boolean;
    error: string;
    saved: boolean;
};

function errorText(error: unknown): string {
    if (error instanceof ApiRequestError) return error.message;
    return 'No se pudo completar la operación. Volvé a intentar.';
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function nextCanchaNumber(canchas: readonly Pick<CanchaRowState, 'cancha'>[]): number {
    let max = 0;
    for (const c of canchas) {
        if (c.cancha > max) max = c.cancha;
    }
    return max + 1;
}

function parseCanchaNumber(raw: string): number | string | null {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
    return trimmed;
}

function appendFeedback(
    host: HTMLElement,
    state: {readonly error: string; readonly saved: boolean},
    errorDataset: Readonly<Record<string, string>>,
    okDataset: Readonly<Record<string, string>>,
    okText: string,
): void {
    if (state.error !== '') {
        const errEl = document.createElement('p');
        errEl.className = 'e-err e-config-msg';
        errEl.setAttribute('role', 'alert');
        Object.assign(errEl.dataset, errorDataset);
        errEl.textContent = state.error;
        host.append(errEl);
    } else if (state.saved) {
        const okEl = document.createElement('p');
        okEl.className = 'e-ok e-config-msg';
        Object.assign(okEl.dataset, okDataset);
        okEl.textContent = okText;
        host.append(okEl);
    }
}

function createTimeInputField(
    label: string,
    name: string,
    datasetKey: string,
    diaSemana: number,
    value: string,
    busy: boolean,
    onInput: (nextValue: string) => void,
): HTMLElement {
    const field = document.createElement('label');
    field.className = 'field';
    const lbl = document.createElement('span');
    lbl.textContent = label;
    const input = document.createElement('input');
    input.type = 'text';
    input.name = name;
    input.setAttribute('list', 'config-horas-list');
    input.placeholder = 'HH:MM';
    input.autocomplete = 'off';
    input.dataset[datasetKey] = String(diaSemana);
    input.value = value;
    input.disabled = busy;
    input.addEventListener('input', () => {
        onInput(input.value);
    });
    field.append(lbl, input);
    return field;
}

export function createConfigView(): ClubViewDefinition {
    return {
        id: CONFIG_VISTA_ID,
        label: 'Canchas y Horario',
        render(container: HTMLElement, context: ClubViewContext) {
            const controller = new AbortController();
            const {signal} = controller;
            const {api, activeClub, activeFecha} = context;

            let loaded = false;
            let loadError = '';
            let canchaRows: CanchaRowState[] = [];
            let newCancha: NewCanchaState = {
                draftNum: '1',
                draftNombre: '',
                busy: false,
                error: '',
                saved: false,
            };
            let horarioRows: HorarioRowState[] = [];

            function upsertCanchaRow(cancha: number, nombre: string): void {
                const existing = canchaRows.find(r => r.cancha === cancha);
                if (existing) {
                    existing.savedNombre = nombre;
                    existing.draftNombre = nombre;
                    existing.busy = false;
                    existing.error = '';
                    existing.saved = true;
                    return;
                }
                canchaRows = [
                    ...canchaRows,
                    {
                        cancha,
                        savedNombre: nombre,
                        draftNombre: nombre,
                        busy: false,
                        error: '',
                        saved: false,
                    },
                ].sort((a, b) => a.cancha - b.cancha);
            }

            async function loadConfig(): Promise<void> {
                loadError = '';
                loaded = false;
                render();
                const weekDates = weekDatesFor(activeFecha);
                try {
                    const results = await Promise.all(
                        weekDates.map(fecha => api.callProcedure<AgendaResult>(
                            'agenda',
                            {club: activeClub.club, fecha},
                            signal,
                        )),
                    );
                    if (signal.aborted) return;

                    const baseCanchas: readonly AgendaCancha[] = results[0]?.canchas ?? [];
                    canchaRows = baseCanchas.map(c => ({
                        cancha: c.cancha,
                        savedNombre: c.nombre,
                        draftNombre: c.nombre,
                        busy: false,
                        error: '',
                        saved: false,
                    }));
                    newCancha = {
                        draftNum: String(nextCanchaNumber(canchaRows)),
                        draftNombre: '',
                        busy: false,
                        error: '',
                        saved: false,
                    };
                    horarioRows = DIAS_SEMANA.map((label, idx) => {
                        const horario = results[idx]?.horario ?? null;
                        return {
                            diaSemana: idx + 1,
                            label,
                            savedHorario: horario,
                            draftApertura: horario?.apertura ?? '',
                            draftCierre: horario?.cierre ?? '',
                            busy: false,
                            error: '',
                            saved: false,
                        };
                    });
                    loaded = true;
                    render();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    loadError = errorText(error);
                    render();
                }
            }

            async function saveCanchaRow(row: CanchaRowState): Promise<void> {
                if (row.busy) return;
                row.busy = true;
                row.error = '';
                row.saved = false;
                render();
                try {
                    await api.callProcedure<Record<string, never>>(
                        'guardar_cancha',
                        {
                            club: activeClub.club,
                            cancha: row.cancha,
                            nombre: row.draftNombre,
                        },
                        signal,
                    );
                    if (signal.aborted) return;
                    const trimmed = row.draftNombre.trim();
                    row.savedNombre = trimmed;
                    row.draftNombre = trimmed;
                    row.busy = false;
                    row.saved = true;
                    render();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    row.busy = false;
                    row.error = errorText(error);
                    render();
                }
            }

            async function addNewCancha(): Promise<void> {
                if (newCancha.busy) return;
                const parsedCancha = parseCanchaNumber(newCancha.draftNum);
                newCancha.busy = true;
                newCancha.error = '';
                newCancha.saved = false;
                render();
                try {
                    await api.callProcedure<Record<string, never>>(
                        'guardar_cancha',
                        {
                            club: activeClub.club,
                            cancha: parsedCancha,
                            nombre: newCancha.draftNombre,
                        },
                        signal,
                    );
                    if (signal.aborted) return;
                    if (typeof parsedCancha === 'number') {
                        upsertCanchaRow(parsedCancha, newCancha.draftNombre.trim());
                    }
                    newCancha = {
                        draftNum: String(nextCanchaNumber(canchaRows)),
                        draftNombre: '',
                        busy: false,
                        error: '',
                        saved: true,
                    };
                    render();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    newCancha.busy = false;
                    newCancha.error = errorText(error);
                    render();
                }
            }

            async function saveHorarioRow(row: HorarioRowState): Promise<void> {
                if (row.busy) return;
                const apertura = row.draftApertura.trim();
                const cierre = row.draftCierre.trim();
                row.busy = true;
                row.error = '';
                row.saved = false;
                render();
                try {
                    await api.callProcedure<Record<string, never>>(
                        'guardar_horario',
                        {
                            club: activeClub.club,
                            dia_semana: row.diaSemana,
                            ...(apertura !== '' ? {apertura} : {}),
                            ...(cierre !== '' ? {cierre} : {}),
                        },
                        signal,
                    );
                    if (signal.aborted) return;
                    if (apertura === '' && cierre === '') {
                        row.savedHorario = null;
                        row.draftApertura = '';
                        row.draftCierre = '';
                    } else {
                        row.savedHorario = {apertura, cierre};
                        row.draftApertura = apertura;
                        row.draftCierre = cierre;
                    }
                    row.busy = false;
                    row.saved = true;
                    render();
                } catch (error) {
                    if (signal.aborted || isAbortError(error)) return;
                    row.busy = false;
                    row.error = errorText(error);
                    render();
                }
            }

            function buildCanchasSection(): HTMLElement {
                const section = document.createElement('section');
                section.className = 'e-config-card';
                section.dataset['configCanchas'] = '';

                const h2 = document.createElement('h2');
                h2.textContent = 'Canchas';

                const note = document.createElement('p');
                note.className = 'e-pop-meta';
                note.dataset['canchasDeleteNote'] = '';
                note.textContent = 'Para borrar una Cancha hay que pedírselo a un Administrador.';

                section.append(h2, note);

                const list = document.createElement('div');
                list.className = 'e-config-list';

                if (canchaRows.length === 0) {
                    const empty = document.createElement('p');
                    empty.className = 'e-pop-meta';
                    empty.dataset['canchasEmpty'] = '';
                    empty.textContent = 'Este Club todavía no tiene Canchas cargadas.';
                    list.append(empty);
                } else {
                    for (const row of canchaRows) {
                        const form = document.createElement('form');
                        form.className = 'e-cancha-row';
                        form.noValidate = true;
                        form.dataset['canchaRow'] = String(row.cancha);

                        const badge = document.createElement('span');
                        badge.className = 'e-cancha-num';
                        badge.textContent = `Cancha ${row.cancha}`;

                        const input = document.createElement('input');
                        input.type = 'text';
                        input.name = 'nombre';
                        input.autocomplete = 'off';
                        input.placeholder = `Cancha ${row.cancha}`;
                        input.setAttribute('aria-label', `Nombre de Cancha ${row.cancha}`);
                        input.dataset['canchaNombreInput'] = String(row.cancha);
                        input.value = row.draftNombre;
                        input.disabled = row.busy;
                        input.addEventListener('input', () => {
                            row.draftNombre = input.value;
                            row.saved = false;
                        });

                        const saveBtn = document.createElement('button');
                        saveBtn.type = 'submit';
                        saveBtn.className = 'e-btn e-sec';
                        saveBtn.dataset['canchaSave'] = String(row.cancha);
                        saveBtn.disabled = row.busy;
                        saveBtn.textContent = row.busy ? 'Guardando…' : 'Renombrar';

                        form.addEventListener('submit', event => {
                            event.preventDefault();
                            void saveCanchaRow(row);
                        });

                        form.append(badge, input, saveBtn);
                        appendFeedback(
                            form,
                            row,
                            {canchaError: String(row.cancha)},
                            {canchaOk: String(row.cancha)},
                            'Guardado',
                        );

                        list.append(form);
                    }
                }
                section.append(list);

                const addTitle = document.createElement('h3');
                addTitle.className = 'e-config-sub';
                addTitle.textContent = 'Agregar Cancha';

                const addForm = document.createElement('form');
                addForm.className = 'e-cancha-add';
                addForm.noValidate = true;
                addForm.dataset['canchaAddForm'] = '';

                const numField = document.createElement('label');
                numField.className = 'field e-cancha-num-field';
                const numLbl = document.createElement('span');
                numLbl.textContent = 'Número';
                const numInput = document.createElement('input');
                numInput.type = 'number';
                numInput.name = 'cancha';
                numInput.dataset['canchaNewNum'] = '';
                numInput.value = newCancha.draftNum;
                numInput.disabled = newCancha.busy;
                numInput.addEventListener('input', () => {
                    newCancha.draftNum = numInput.value;
                    newCancha.saved = false;
                });
                numField.append(numLbl, numInput);

                const nameField = document.createElement('label');
                nameField.className = 'field e-cancha-name-field';
                const nameLbl = document.createElement('span');
                nameLbl.textContent = 'Nombre';
                const nameInput = document.createElement('input');
                nameInput.type = 'text';
                nameInput.name = 'nombre';
                nameInput.autocomplete = 'off';
                nameInput.placeholder = `Ej. Cancha ${nextCanchaNumber(canchaRows)}`;
                nameInput.dataset['canchaNewNombre'] = '';
                nameInput.value = newCancha.draftNombre;
                nameInput.disabled = newCancha.busy;
                nameInput.addEventListener('input', () => {
                    newCancha.draftNombre = nameInput.value;
                    newCancha.saved = false;
                });
                nameField.append(nameLbl, nameInput);

                const addBtn = document.createElement('button');
                addBtn.type = 'submit';
                addBtn.className = 'e-btn e-go e-cancha-add-btn';
                addBtn.dataset['canchaAddSubmit'] = '';
                addBtn.disabled = newCancha.busy;
                addBtn.textContent = newCancha.busy ? 'Agregando…' : 'Agregar Cancha';

                addForm.addEventListener('submit', event => {
                    event.preventDefault();
                    void addNewCancha();
                });

                addForm.append(numField, nameField, addBtn);
                section.append(addTitle, addForm);
                appendFeedback(
                    section,
                    newCancha,
                    {canchaAddError: ''},
                    {canchaAddOk: ''},
                    'Cancha guardada',
                );

                return section;
            }

            function buildHorarioSection(): HTMLElement {
                const section = document.createElement('section');
                section.className = 'e-config-card';
                section.dataset['configHorario'] = '';

                const h2 = document.createElement('h2');
                h2.textContent = 'Horario semanal';

                const hint = document.createElement('p');
                hint.className = 'e-pop-meta';
                hint.textContent = 'Bloques de 30 min (hasta 24:00). Dejá ambos campos vacíos o tocá Cerrado para cerrar ese día.';

                const datalist = document.createElement('datalist');
                datalist.id = 'config-horas-list';
                for (const hora of HORA_BLOQUE_OPTIONS) {
                    const opt = document.createElement('option');
                    opt.value = hora;
                    datalist.append(opt);
                }

                const list = document.createElement('div');
                list.className = 'e-horario-list';

                for (const row of horarioRows) {
                    const form = document.createElement('form');
                    form.className = 'e-horario-row';
                    form.noValidate = true;
                    form.dataset['horarioRow'] = String(row.diaSemana);

                    const dayHeader = document.createElement('div');
                    dayHeader.className = 'e-horario-day';
                    const dayName = document.createElement('strong');
                    dayName.textContent = row.label;
                    const statusBadge = document.createElement('span');
                    statusBadge.className = `e-horario-badge${row.savedHorario === null ? ' closed' : ''}`;
                    statusBadge.dataset['horarioStatus'] = String(row.diaSemana);
                    statusBadge.textContent = row.savedHorario === null
                        ? 'Cerrado'
                        : `${row.savedHorario.apertura}–${row.savedHorario.cierre}`;
                    dayHeader.append(dayName, statusBadge);

                    const apField = createTimeInputField(
                        'Apertura',
                        'apertura',
                        'horarioApertura',
                        row.diaSemana,
                        row.draftApertura,
                        row.busy,
                        value => {
                            row.draftApertura = value;
                            row.saved = false;
                        },
                    );
                    const ciField = createTimeInputField(
                        'Cierre',
                        'cierre',
                        'horarioCierre',
                        row.diaSemana,
                        row.draftCierre,
                        row.busy,
                        value => {
                            row.draftCierre = value;
                            row.saved = false;
                        },
                    );

                    const actions = document.createElement('div');
                    actions.className = 'e-horario-actions';

                    const saveBtn = document.createElement('button');
                    saveBtn.type = 'submit';
                    saveBtn.className = 'e-btn e-go';
                    saveBtn.dataset['horarioSave'] = String(row.diaSemana);
                    saveBtn.disabled = row.busy;
                    saveBtn.textContent = row.busy ? 'Guardando…' : 'Guardar';

                    const clearBtn = document.createElement('button');
                    clearBtn.type = 'button';
                    clearBtn.className = 'e-btn e-sec';
                    clearBtn.dataset['horarioClear'] = String(row.diaSemana);
                    clearBtn.disabled = row.busy;
                    clearBtn.textContent = 'Cerrado';
                    clearBtn.addEventListener('click', () => {
                        row.draftApertura = '';
                        row.draftCierre = '';
                        void saveHorarioRow(row);
                    });

                    actions.append(saveBtn, clearBtn);

                    form.addEventListener('submit', event => {
                        event.preventDefault();
                        void saveHorarioRow(row);
                    });

                    form.append(dayHeader, apField, ciField, actions);
                    appendFeedback(
                        form,
                        row,
                        {horarioError: String(row.diaSemana)},
                        {horarioOk: String(row.diaSemana)},
                        'Guardado',
                    );

                    list.append(form);
                }

                section.append(h2, hint, datalist, list);
                return section;
            }

            function render(): void {
                const y = typeof window !== 'undefined' && typeof window.scrollY === 'number' ? window.scrollY : 0;
                const app = document.createElement('div');
                app.className = 'e-app';
                app.dataset['vistaPanel'] = CONFIG_VISTA_ID;

                const head = document.createElement('header');
                head.className = 'e-head';
                const title = document.createElement('h1');
                title.dataset['configClub'] = activeClub.club;
                title.textContent = activeClub.nombre;
                const sub = document.createElement('span');
                sub.className = 'e-head-fecha';
                sub.textContent = 'Canchas y Horario';
                head.append(title, sub);
                app.append(head);

                if (loadError !== '') {
                    const err = document.createElement('p');
                    err.className = 'e-err';
                    err.dataset['configError'] = '';
                    err.textContent = loadError;
                    app.append(err);
                } else if (!loaded) {
                    const loading = document.createElement('p');
                    loading.className = 'e-pop-meta';
                    loading.textContent = 'Cargando configuración del Club...';
                    app.append(loading);
                } else {
                    const grid = document.createElement('div');
                    grid.className = 'e-config-grid';
                    grid.append(buildCanchasSection(), buildHorarioSection());
                    app.append(grid);
                }

                container.replaceChildren(app);
                if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
                    window.scrollTo(0, y);
                }
            }

            void loadConfig();

            return () => {
                controller.abort();
            };
        },
    };
}
