import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ApiRequestError,
    createApiClient,
} from '../front-clubes/dist/api.js';
import {
    addDays,
    BLOCK_HEIGHT_PX,
    blockIndexToTime,
    computeValidStartIndices,
    formatDuracion,
    formatFechaCorta,
    formatFechaLarga,
    isoDayOfWeek,
    isRangeFree,
    reservationDisplayName,
    sameReservationKey,
    timeToBlockIndex,
    weekDatesFor,
} from '../front-clubes/dist/format.js';
import {
    createNavWidget,
    isPlainNavigationClick,
    setNavWidgetActive,
} from '../front-clubes/dist/nav.js';
import {
    DEFAULT_VISTA,
    DEFAULT_VISTAS,
    formatUrlSearch,
    parseUrlState,
    vistaHref,
} from '../front-clubes/dist/url-state.js';
import {createViewRegistry} from '../front-clubes/dist/views.js';
import {createAgendaView} from '../front-clubes/dist/agenda.js';
import {CONFIG_VISTA_ID, createConfigView} from '../front-clubes/dist/config-view.js';
import {createAgendaEditHooks} from '../front-clubes/dist/agenda-edit.js';

function createFakeDom() {
    function makeNode(tagName) {
        const attrs = new Map();
        const classes = new Set();
        const listeners = new Map();
        const children = [];
        const style = {setProperty() {}};
        const syncClassAttr = () => {
            if (classes.size === 0) attrs.delete('class');
            else attrs.set('class', [...classes].join(' '));
        };
        const dataset = new Proxy({}, {
            get(_target, prop) {
                if (typeof prop !== 'string') return undefined;
                return attrs.get('data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()));
            },
            set(_target, prop, value) {
                if (typeof prop !== 'string') return false;
                attrs.set('data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()), String(value));
                return true;
            },
            deleteProperty(_target, prop) {
                if (typeof prop !== 'string') return false;
                attrs.delete('data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()));
                return true;
            },
        });
        const node = {
            tagName: tagName.toUpperCase(),
            dataset,
            children,
            style,
            textContent: '',
            value: '',
            disabled: false,
            hidden: false,
            type: '',
            id: '',
            placeholder: '',
            autocomplete: '',
            focused: false,
            get name() { return attrs.get('name') ?? ''; },
            set name(v) { attrs.set('name', String(v)); },
            classList: {
                add(...names) { for (const n of names) if (n) classes.add(n); syncClassAttr(); },
                remove(...names) { for (const n of names) classes.delete(n); syncClassAttr(); },
                toggle(n, force) {
                    const active = force === undefined ? !classes.has(n) : force;
                    if (active) classes.add(n);
                    else classes.delete(n);
                    syncClassAttr();
                    return active;
                },
                contains(n) { return classes.has(n); },
            },
            get className() { return attrs.get('class') ?? ''; },
            set className(v) {
                classes.clear();
                for (const p of String(v).split(/\s+/).filter(Boolean)) classes.add(p);
                syncClassAttr();
            },
            get href() { return attrs.get('href') ?? ''; },
            set href(v) { attrs.set('href', String(v)); },
            get title() { return attrs.get('title') ?? ''; },
            set title(v) { attrs.set('title', String(v)); },
            get target() { return attrs.get('target') ?? ''; },
            set target(v) { attrs.set('target', String(v)); },
            focus() { this.focused = true; },
            setAttribute(name, v) {
                attrs.set(name, String(v));
                if (name === 'class') {
                    classes.clear();
                    for (const p of String(v).split(/\s+/).filter(Boolean)) classes.add(p);
                }
            },
            getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
            hasAttribute(name) { return attrs.has(name); },
            removeAttribute(name) { attrs.delete(name); },
            append(...items) {
                for (const item of items) {
                    const child = typeof item === 'string' ? {tagName: '#TEXT', textContent: item, children: []} : item;
                    child.parentNode = node;
                    children.push(child);
                }
            },
            replaceChildren(...items) {
                children.length = 0;
                node.append(...items);
            },
            closest(selector) {
                let cur = node;
                const pred = matches(selector);
                while (cur) {
                    if (pred(cur)) return cur;
                    cur = cur.parentNode ?? null;
                }
                return null;
            },
            addEventListener(type, fn) {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            dispatch(type, init = {}) {
                const event = {
                    type,
                    button: 0,
                    pointerType: 'mouse',
                    ctrlKey: false,
                    metaKey: false,
                    shiftKey: false,
                    altKey: false,
                    defaultPrevented: false,
                    target: node,
                    preventDefault() { this.defaultPrevented = true; },
                    ...init,
                };
                for (const fn of listeners.get(type) ?? []) fn(event);
                return event;
            },
            querySelector(selector) {
                return node.findAll(matches(selector))[0] ?? null;
            },
            findAll(pred) {
                const out = [];
                const walk = cur => {
                    if (pred(cur)) out.push(cur);
                    for (const ch of cur.children ?? []) walk(ch);
                };
                walk(node);
                return out;
            },
        };
        return node;
    }

    function matches(selector) {
        const attrMatch = /^(?:([a-z]+))?\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
        if (attrMatch) {
            const tag = attrMatch[1]?.toUpperCase();
            const attr = attrMatch[2];
            const val = attrMatch[3];
            return cur => (!tag || cur.tagName === tag)
                && cur.hasAttribute?.(attr)
                && (val === undefined || cur.getAttribute(attr) === val);
        }
        if (selector.startsWith('.')) {
            const cls = selector.slice(1);
            return cur => cur.classList?.contains(cls) ?? false;
        }
        return () => false;
    }

    return {
        makeNode,
        install() {
            const previousDocument = globalThis.document;
            const docListeners = new Map();
            let pointTarget = null;
            globalThis.document = {
                createElement(tag) { return makeNode(tag); },
                elementFromPoint() { return pointTarget; },
                setPointTarget(el) { pointTarget = el; },
                addEventListener(type, fn) {
                    const list = docListeners.get(type) ?? [];
                    list.push(fn);
                    docListeners.set(type, list);
                },
                removeEventListener(type, fn) {
                    const list = docListeners.get(type) ?? [];
                    docListeners.set(type, list.filter(item => item !== fn));
                },
                dispatch(type, init = {}) {
                    const event = {
                        type,
                        button: 0,
                        pointerType: 'mouse',
                        clientX: 0,
                        clientY: 0,
                        key: '',
                        preventDefault() {},
                        ...init,
                    };
                    for (const fn of [...(docListeners.get(type) ?? [])]) fn(event);
                    return event;
                },
            };
            return () => {
                if (previousDocument === undefined) delete globalThis.document;
                else globalThis.document = previousDocument;
            };
        },
    };
}

test('front-clubes url-state parses vista/club/fecha and supports extensible vistas for #29', () => {
    assert.deepEqual(DEFAULT_VISTAS, ['agenda']);
    assert.equal(DEFAULT_VISTA, 'agenda');

    assert.deepEqual(parseUrlState(''), {vista: 'agenda', params: {}});
    assert.deepEqual(parseUrlState('?vista=otra&club=palermo&fecha=2026-12-01'), {
        vista: 'agenda',
        club: 'palermo',
        fecha: '2026-12-01',
        params: {},
    });
    assert.deepEqual(parseUrlState('?vista=canchas&club=palermo&fecha=invalida&extra=1', ['agenda', 'canchas']), {
        vista: 'canchas',
        club: 'palermo',
        params: {extra: '1'},
    });

    assert.equal(vistaHref('agenda'), '?vista=agenda');
    assert.equal(vistaHref('agenda', {club: 'palermo', fecha: '2026-12-01'}), '?vista=agenda&club=palermo&fecha=2026-12-01');
    assert.equal(formatUrlSearch({vista: 'canchas', club: 'hollywood', fecha: '', params: {a: 'b'}}), '?vista=canchas&club=hollywood&a=b');
});

test('front-clubes nav widget renders <a data-nav-widget> and respects Ctrl+click', () => {
    const dom = createFakeDom();
    const restore = dom.install();
    try {
        const navigated = [];
        const link = createNavWidget({
            href: '?vista=agenda&club=palermo&fecha=2026-12-01',
            label: 'Pádel Palermo',
            active: true,
            className: 'e-nav-pill',
            dataset: {clubSwitch: 'palermo'},
            onNavigate: href => navigated.push(href),
        });
        assert.equal(link.tagName, 'A');
        assert.equal(link.hasAttribute('data-nav-widget'), true);
        assert.equal(link.getAttribute('aria-current'), 'page');
        assert.equal(isPlainNavigationClick({button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false}), true);
        assert.equal(isPlainNavigationClick({button: 0, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false}), false);

        const plain = link.dispatch('click');
        assert.equal(plain.defaultPrevented, true);
        assert.deepEqual(navigated, ['?vista=agenda&club=palermo&fecha=2026-12-01']);

        const ctrl = link.dispatch('click', {ctrlKey: true});
        assert.equal(ctrl.defaultPrevented, false);
        assert.equal(navigated.length, 1);

        setNavWidgetActive(link, false);
        assert.equal(link.classList.contains('on'), false);
        assert.equal(link.getAttribute('aria-current'), null);
    } finally {
        restore();
    }
});

test('front-clubes api client stores session in memory, fetches /clubes/reloj, and handles 401 expiry', async () => {
    const calls = [];
    const responses = [
        {status: 200, body: {token: 'tok-enc', expiresIn: 3600, user: {id: 'u1', usuario: 'enc_palermo'}}},
        {status: 200, body: {desde: '2026-12-01', hasta: '2026-12-15', horaActual: '14:15'}},
        {status: 200, body: [{club: 'palermo', nombre: 'Pádel Palermo'}]},
        {status: 401, body: {error: 'La sesión venció.', codigo: 'sin_sesion'}},
    ];
    let expired = 0;
    const api = createApiClient({
        fetch: async (url, init) => {
            calls.push({url: String(url), init});
            const next = responses.shift();
            return new Response(JSON.stringify(next.body), {
                status: next.status,
                headers: {'Content-Type': 'application/json'},
            });
        },
        onSessionExpired: () => { expired++; },
    });

    await api.login('enc_palermo', 'encargado_palermo');
    assert.equal(api.isAuthenticated(), true);

    const clock = await api.getClock();
    assert.deepEqual(clock, {desde: '2026-12-01', hasta: '2026-12-15', horaActual: '14:15'});
    assert.equal(calls[1].url, '/clubes/reloj');
    assert.equal(calls[1].init.method, 'GET');

    const clubs = await api.callProcedure('mis_clubes');
    assert.deepEqual(clubs, [{club: 'palermo', nombre: 'Pádel Palermo'}]);

    await assert.rejects(
        () => api.callProcedure('agenda', {club: 'palermo', fecha: '2026-12-01'}),
        err => err instanceof ApiRequestError && err.status === 401 && err.codigo === 'sin_sesion',
    );
    assert.equal(api.isAuthenticated(), false);
    assert.equal(expired, 1);
});

test('front-clubes format helpers handle 40px blocks, a_nombre_de fallback, ranges, and dates', () => {
    assert.equal(BLOCK_HEIGHT_PX, 40);
    assert.equal(timeToBlockIndex('08:00'), 16);
    assert.equal(timeToBlockIndex('24:00'), 48);
    assert.equal(blockIndexToTime(17), '08:30');
    assert.equal(blockIndexToTime(48), '24:00');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(formatFechaCorta('2026-11-25'), 'Mié 25 nov');
    assert.equal(formatFechaLarga('2026-11-25'), 'Miércoles 25 de noviembre');
    assert.equal(formatDuracion(2), '1 h');
    assert.equal(formatDuracion(3), '1 h 30');

    assert.equal(reservationDisplayName({titular: 'ana', a_nombre_de: null}), 'ana');
    assert.equal(reservationDisplayName({titular: 'ana', a_nombre_de: '  '}), 'ana');
    assert.equal(reservationDisplayName({titular: 'enc_palermo', a_nombre_de: 'Teléfono Carlos'}), 'Teléfono Carlos');

    const r1 = {
        club: 'palermo',
        cancha: 1,
        fecha: '2026-12-01',
        hora_inicio: '19:00',
        hora_fin: '20:30',
        titular: 'ana',
        a_nombre_de: null,
        partida: {anotados: 2},
    };
    assert.equal(sameReservationKey(r1, {...r1}), true);

    const bounds = {openIdx: 36, closeIdx: 44, afterHora: '18:15'}; // 18:00 .. 22:00, started <= 18:15
    assert.equal(isRangeFree([r1], 1, 36, 38, bounds), false); // 18:00 <= 18:15
    assert.equal(isRangeFree([r1], 1, 37, 39, bounds), false); // 18:30-19:30 overlaps 19:00-20:30
    assert.equal(isRangeFree([r1], 1, 41, 43, bounds), true);  // 20:30-21:30 free
    assert.equal(isRangeFree([r1], 1, 37, 39, {...bounds, exclude: r1}), true); // #28 self-overlap ignored!

    assert.deepEqual(
        computeValidStartIndices([r1], 1, 2, bounds).map(blockIndexToTime),
        ['20:30', '21:00'],
    );
});

test('createAgendaView exposes extension hooks for #28 and createViewRegistry supports #29 views', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const dom = createFakeDom();
    const restore = dom.install();
    try {
        const defaultAgenda = createAgendaView();
        const registry = createViewRegistry([defaultAgenda], [{
            id: 'canchas',
            label: 'Canchas',
            render() {},
        }]);
        assert.deepEqual(registry.list.map(v => v.id), ['agenda', 'canchas']);

        const hookEvents = [];
        const customAgenda = createAgendaView({
            onSlotPointerDown(ctx) {
                hookEvents.push(['slot', ctx.cancha, ctx.hora]);
                return true;
            },
            onSelectReservation(ctx) {
                hookEvents.push(['res', ctx.reserva.cancha, ctx.reserva.hora_inicio]);
                return true;
            },
            renderColumnOverlay(ctx) {
                hookEvents.push(['overlay', ctx.cancha.cancha]);
            },
        });

        const container = dom.makeNode('div');
        const cleanup = customAgenda.render(container, {
            api: {
                getSession: () => null,
                getUser: () => ({id: 'u1', usuario: 'enc_palermo'}),
                isAuthenticated: () => true,
                clearSession: () => {},
                login: async () => { throw new Error('unused'); },
                logout: async () => {},
                getClock: async () => ({desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'}),
                callProcedure: async () => ({
                    horario: {apertura: '18:00', cierre: '21:00'},
                    canchas: [{cancha: 1, nombre: 'Cancha 1'}],
                    reservas: [{
                        club: 'palermo',
                        cancha: 1,
                        fecha: '2026-12-01',
                        hora_inicio: '19:00',
                        hora_fin: '20:00',
                        titular: 'ana',
                        a_nombre_de: 'Carlos',
                        partida: {anotados: 3},
                    }],
                }),
            },
            user: {id: 'u1', usuario: 'enc_palermo'},
            clubs: [{club: 'palermo', nombre: 'Pádel Palermo'}],
            activeClub: {club: 'palermo', nombre: 'Pádel Palermo'},
            activeFecha: '2026-12-01',
            clock: {desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'},
            urlState: parseUrlState('?vista=agenda&club=palermo&fecha=2026-12-01'),
            navigate: () => {},
            createNav: opts => {
                const a = dom.makeNode('a');
                a.href = opts.href;
                a.dataset['navWidget'] = '';
                a.textContent = opts.label;
                return a;
            },
            reload: () => {},
        });

        await flush();
        await flush();

        const slot = container.querySelector('[data-hora="18:00"]');
        assert.ok(slot);
        slot.dispatch('pointerdown');

        const resBtn = container.querySelector('[data-res-inicio="19:00"]');
        assert.ok(resBtn);
        resBtn.dispatch('click');

        assert.deepEqual(hookEvents, [
            ['overlay', 1],
            ['slot', 1, '18:00'],
            ['res', 1, '19:00'],
        ]);

        cleanup?.();
    } finally {
        restore();
    }
});

test('isoDayOfWeek and weekDatesFor compute Mon..Sun dates for any date', () => {
    // 2026-12-01 is Tuesday (2), 2026-12-06 is Sunday (7), 2026-11-30 is Monday (1).
    assert.equal(isoDayOfWeek('2026-11-30'), 1);
    assert.equal(isoDayOfWeek('2026-12-01'), 2);
    assert.equal(isoDayOfWeek('2026-12-06'), 7);

    assert.deepEqual(weekDatesFor('2026-12-01'), [
        '2026-11-30',
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-05',
        '2026-12-06',
    ]);
    assert.deepEqual(weekDatesFor('2026-12-06'), [
        '2026-11-30',
        '2026-12-01',
        '2026-12-02',
        '2026-12-03',
        '2026-12-04',
        '2026-12-05',
        '2026-12-06',
    ]);
});

test('createConfigView loads 7 days via agenda, saves/renames Canchas, saves/clears Horario, and shows verbatim backend errors', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const dom = createFakeDom();
    const restore = dom.install();
    try {
        assert.equal(CONFIG_VISTA_ID, 'config');
        const configView = createConfigView();
        assert.equal(configView.id, 'config');
        assert.equal(configView.label, 'Canchas y Horario');

        const calls = [];
        let canchas = [
            {cancha: 1, nombre: 'Cancha 1'},
            {cancha: 2, nombre: 'Cancha 2'},
        ];
        const horarios = new Map([
            [1, {apertura: '08:00', cierre: '23:00'}],
            [2, {apertura: '08:00', cierre: '23:00'}],
            [3, {apertura: '08:00', cierre: '23:00'}],
            [4, {apertura: '08:00', cierre: '23:00'}],
            [5, {apertura: '08:00', cierre: '23:00'}],
            [6, {apertura: '09:00', cierre: '22:00'}],
        ]);

        const container = dom.makeNode('div');
        const cleanup = configView.render(container, {
            api: {
                getSession: () => null,
                getUser: () => ({id: 'u1', usuario: 'enc_palermo'}),
                isAuthenticated: () => true,
                clearSession: () => {},
                login: async () => { throw new Error('unused'); },
                logout: async () => {},
                getClock: async () => ({desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'}),
                callProcedure: async (name, params) => {
                    calls.push({name, params});
                    if (name === 'agenda') {
                        const dow = isoDayOfWeek(String(params.fecha));
                        return {
                            horario: horarios.get(dow) ?? null,
                            canchas,
                            reservas: [],
                        };
                    }
                    if (name === 'guardar_cancha') {
                        const existing = canchas.find(c => c.cancha === params.cancha);
                        if (existing) {
                            canchas = canchas.map(c => c.cancha === params.cancha ? {cancha: c.cancha, nombre: String(params.nombre)} : c);
                        } else {
                            canchas = [...canchas, {cancha: Number(params.cancha), nombre: String(params.nombre)}];
                        }
                        return {};
                    }
                    if (name === 'guardar_horario') {
                        if (params.apertura === '22:00' && params.cierre === '10:00') {
                            throw new ApiRequestError(409, 'El cierre debe ser posterior a la apertura.', 'cierre_antes_de_apertura');
                        }
                        const dia = Number(params.dia_semana);
                        if (params.apertura === undefined && params.cierre === undefined) {
                            horarios.delete(dia);
                        } else {
                            horarios.set(dia, {apertura: String(params.apertura), cierre: String(params.cierre)});
                        }
                        return {};
                    }
                    throw new Error(`Unexpected procedure: ${name}`);
                },
            },
            user: {id: 'u1', usuario: 'enc_palermo'},
            clubs: [{club: 'palermo', nombre: 'Pádel Palermo'}],
            activeClub: {club: 'palermo', nombre: 'Pádel Palermo'},
            activeFecha: '2026-12-01',
            clock: {desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'},
            urlState: parseUrlState('?vista=config&club=palermo&fecha=2026-12-01', ['agenda', 'config']),
            navigate: () => {},
            createNav: opts => {
                const a = dom.makeNode('a');
                a.href = opts.href;
                a.dataset['navWidget'] = '';
                a.textContent = opts.label;
                return a;
            },
            reload: () => {},
        });

        await flush();
        await flush();

        // Loaded using 7 agenda calls Mon..Sun.
        const agendaCalls = calls.filter(c => c.name === 'agenda');
        assert.equal(agendaCalls.length, 7);
        assert.deepEqual(
            agendaCalls.map(c => c.params.fecha),
            ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'],
        );

        // Admin-delete note is rendered.
        const note = container.querySelector('[data-canchas-delete-note]');
        assert.ok(note);
        assert.match(note.textContent, /Administrador/);

        // Rename Cancha 2.
        const renameInput = container.querySelector('[data-cancha-nombre-input="2"]');
        assert.ok(renameInput);
        renameInput.value = 'Cancha Techada';
        renameInput.dispatch('input');
        const renameForm = container.querySelector('[data-cancha-row="2"]');
        assert.ok(renameForm);
        renameForm.dispatch('submit');
        await flush();
        await flush();
        assert.ok(calls.some(c => c.name === 'guardar_cancha' && c.params.cancha === 2 && c.params.nombre === 'Cancha Techada'));

        // Add Cancha 3.
        const newNum = container.querySelector('[data-cancha-new-num]');
        const newNombre = container.querySelector('[data-cancha-new-nombre]');
        assert.equal(newNum.value, '3');
        newNombre.value = 'Cancha 3';
        newNombre.dispatch('input');
        const addForm = container.querySelector('[data-cancha-add-form]');
        addForm.dispatch('submit');
        await flush();
        await flush();
        assert.ok(calls.some(c => c.name === 'guardar_cancha' && c.params.cancha === 3 && c.params.nombre === 'Cancha 3'));
        assert.ok(container.querySelector('[data-cancha-row="3"]'));

        // Verbatim backend error when cierre <= apertura on Sunday (7).
        const ap7 = container.querySelector('[data-horario-apertura="7"]');
        const ci7 = container.querySelector('[data-horario-cierre="7"]');
        ap7.value = '22:00';
        ap7.dispatch('input');
        ci7.value = '10:00';
        ci7.dispatch('input');
        container.querySelector('[data-horario-row="7"]').dispatch('submit');
        await flush();
        const err7 = container.querySelector('[data-horario-error="7"]');
        assert.ok(err7);
        assert.equal(err7.textContent, 'El cierre debe ser posterior a la apertura.');

        // Valid Sunday save with 24:00.
        ap7.value = '10:00';
        ap7.dispatch('input');
        ci7.value = '24:00';
        ci7.dispatch('input');
        container.querySelector('[data-horario-row="7"]').dispatch('submit');
        await flush();
        await flush();
        assert.ok(calls.some(c =>
            c.name === 'guardar_horario'
            && c.params.dia_semana === 7
            && c.params.apertura === '10:00'
            && c.params.cierre === '24:00'));

        // Clear Monday (1) via Cerrado button -> omits apertura & cierre.
        container.querySelector('[data-horario-clear="1"]').dispatch('click');
        await flush();
        await flush();
        assert.ok(calls.some(c =>
            c.name === 'guardar_horario'
            && c.params.dia_semana === 1
            && !('apertura' in c.params)
            && !('cierre' in c.params)));

        cleanup?.();
    } finally {
        restore();
    }
});

test('createAgendaEditHooks handles drag-to-reserve popover, single-click modal fallback, and reservation click-to-edit/cancel', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const dom = createFakeDom();
    const restore = dom.install();
    try {
        const procCalls = [];
        let failNextReschedule = false;
        const api = {
            getSession: () => null,
            getUser: () => ({id: 'u1', usuario: 'enc_palermo'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getClock: async () => ({desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'}),
            callProcedure: async (name, params) => {
                procCalls.push({name, params});
                if (name === 'agenda') {
                    return {
                        horario: {apertura: '18:00', cierre: '22:00'},
                        canchas: [{cancha: 1, nombre: 'Cancha 1'}],
                        reservas: [{
                            club: 'palermo',
                            cancha: 1,
                            fecha: '2026-12-01',
                            hora_inicio: '19:30',
                            hora_fin: '20:30',
                            titular: 'ana',
                            a_nombre_de: 'Ana María',
                            partida: {anotados: 2},
                        }],
                    };
                }
                if (name === 'cambiar_horario_reserva' && failNextReschedule) {
                    failNextReschedule = false;
                    throw new ApiRequestError(409, 'Ese horario ya está ocupado.', 'horario_ocupado');
                }
                return {};
            },
        };

        const agenda = createAgendaView(createAgendaEditHooks(api));
        const container = dom.makeNode('div');
        const cleanup = agenda.render(container, {
            api,
            user: {id: 'u1', usuario: 'enc_palermo'},
            clubs: [{club: 'palermo', nombre: 'Pádel Palermo'}],
            activeClub: {club: 'palermo', nombre: 'Pádel Palermo'},
            activeFecha: '2026-12-01',
            clock: {desde: '2026-12-01', hasta: '2026-12-15', horaActual: '10:00'},
            urlState: parseUrlState('?vista=agenda&club=palermo&fecha=2026-12-01'),
            navigate: () => {},
            createNav: opts => {
                const a = dom.makeNode('a');
                a.href = opts.href;
                a.dataset['navWidget'] = '';
                a.textContent = opts.label;
                return a;
            },
            reload: () => {},
        });

        await flush();
        await flush();
        const slot1800 = container.querySelector('[data-hora="18:00"]');
        assert.ok(slot1800);
        slot1800.dispatch('pointerdown');
        assert.equal(slot1800.classList.contains('sel'), true);
        globalThis.document.dispatch('pointerup');
        assert.equal(slot1800.classList.contains('sel'), false);
        assert.ok(container.querySelector('[data-reserva-modal]'));
        container.querySelector('[data-modal-close]').dispatch('click');
        assert.equal(container.querySelector('[data-reserva-modal]'), null);

        // 2. Drag across 18:00 -> 18:30 -> 19:00 (3 blocks), attempt onto occupied 19:30 (ignored), release -> simple popover.
        const slot1800Drag = container.querySelector('[data-hora="18:00"]');
        const slot1830 = container.querySelector('[data-hora="18:30"]');
        const slot1900 = container.querySelector('[data-hora="19:00"]');
        const slot1930 = container.querySelector('[data-hora="19:30"]');
        slot1800Drag.dispatch('pointerdown');
        globalThis.document.setPointTarget(slot1900);
        globalThis.document.dispatch('pointermove');
        assert.equal(slot1800Drag.classList.contains('sel'), true);
        assert.equal(slot1830.classList.contains('sel'), true);
        assert.equal(slot1900.classList.contains('sel'), true);

        globalThis.document.setPointTarget(slot1930);
        globalThis.document.dispatch('pointermove');
        assert.equal(slot1930.classList.contains('sel'), false);

        globalThis.document.dispatch('pointerup');
        const popCreate = container.querySelector('[data-reserva-popover]');
        assert.ok(popCreate);
        assert.ok(container.querySelector('[data-agenda-draft]'));
        assert.equal(popCreate.querySelector('[data-step-value="ini"]').textContent, '18:00');
        assert.equal(popCreate.querySelector('[data-step-value="fin"]').textContent, '19:30');
        assert.equal(popCreate.querySelector('[data-pop-dur]').textContent, '1 h 30');

        // Step Inicio +1 -> 18:30 (now 1 h), type a_nombre_de, submit -> calls reservar!
        popCreate.querySelector('[data-step="ini:1"]').dispatch('click');
        assert.equal(container.querySelector('[data-step-value="ini"]').textContent, '18:30');
        assert.equal(container.querySelector('[data-pop-dur]').textContent, '1 h');
        const nameInput = container.querySelector('input[name="a_nombre_de"]');
        nameInput.value = 'Turno Drag';
        nameInput.dispatch('input');
        container.querySelector('[data-reserva-popover]').dispatch('submit');
        await flush();
        await flush();

        assert.deepEqual(
            procCalls.find(c => c.name === 'reservar'),
            {
                name: 'reservar',
                params: {
                    club: 'palermo',
                    cancha: 1,
                    fecha: '2026-12-01',
                    hora_inicio: '18:30',
                    bloques: 2,
                    a_nombre_de: 'Turno Drag',
                },
            },
        );

        // 3. Click existing reservation (19:30-20:30) -> edit popover with Inicio/Fin steppers, Guardar & Cancelar reserva.
        const resBtn = container.querySelector('[data-res-inicio="19:30"]');
        assert.ok(resBtn);
        resBtn.dispatch('click');
        assert.equal(container.querySelector('[data-res-inicio="19:30"]').classList.contains('editing'), true);
        assert.ok(container.querySelector('[data-agenda-draft]'));
        assert.equal(container.querySelector('[data-step-value="ini"]').textContent, '19:30');
        assert.equal(container.querySelector('[data-step-value="fin"]').textContent, '20:30');

        // Step Inicio -1 (19:00) and Fin +1 (21:00); first simulate 409 error -> inline alert, then succeed!
        container.querySelector('[data-step="ini:-1"]').dispatch('click');
        container.querySelector('[data-step="fin:1"]').dispatch('click');
        assert.equal(container.querySelector('[data-step-value="ini"]').textContent, '19:00');
        assert.equal(container.querySelector('[data-step-value="fin"]').textContent, '21:00');

        failNextReschedule = true;
        container.querySelector('[data-reserva-popover]').dispatch('submit');
        await flush();
        assert.equal(container.querySelector('[data-pop-error]').textContent, 'Ese horario ya está ocupado.');

        container.querySelector('[data-reserva-popover]').dispatch('submit');
        await flush();
        await flush();

        assert.deepEqual(
            procCalls.filter(c => c.name === 'cambiar_horario_reserva').at(-1),
            {
                name: 'cambiar_horario_reserva',
                params: {
                    club: 'palermo',
                    cancha: 1,
                    fecha: '2026-12-01',
                    hora_inicio: '19:30',
                    nuevo_inicio: '19:00',
                    nuevo_fin: '21:00',
                },
            },
        );

        // 4. Re-open existing reservation and click Cancelar reserva -> calls cancelar_reserva!
        container.querySelector('[data-res-inicio="19:30"]').dispatch('click');
        container.querySelector('[data-pop-cancel]').dispatch('click');
        await flush();
        await flush();
        assert.deepEqual(
            procCalls.find(c => c.name === 'cancelar_reserva'),
            {
                name: 'cancelar_reserva',
                params: {
                    club: 'palermo',
                    cancha: 1,
                    fecha: '2026-12-01',
                    hora_inicio: '19:30',
                },
            },
        );

        cleanup?.();
    } finally {
        restore();
    }
});
