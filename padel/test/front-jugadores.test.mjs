import assert from 'node:assert/strict';
import test from 'node:test';
import {
    authModeHref,
    DEFAULT_TAB,
    formatUrlSearch,
    isTabId,
    parseUrlState,
    tabHref,
    TABS,
} from '../front-jugadores/dist/url-state.js';
import {
    createNavWidget,
    isPlainNavigationClick,
    setNavWidgetActive,
} from '../front-shared/dist/nav.js';
import {
    ApiRequestError,
    createApiClient,
} from '../front-jugadores/dist/api.js';
import {
    computeValidStarts,
    dateRange,
    formatDuracion,
    formatFechaCorta,
    formatFechaLarga,
    formatFechaTile,
    formatHorario,
    formatRango,
    playerInitials,
} from '../front-jugadores/dist/format.js';
import {createClubesTab} from '../front-jugadores/dist/clubes.js';
import {openBookingSheet} from '../front-jugadores/dist/booking-sheet.js';
import {createMisReservasTab} from '../front-jugadores/dist/mis-reservas.js';
import {createPartidasTab} from '../front-jugadores/dist/partidas.js';
import {createPlayersApp} from '../front-jugadores/dist/main.js';
import {createSearchFlowState, mountSearchFlow} from '../front-jugadores/dist/search-flow.js';
import {parseUrlState as parseState} from '../front-jugadores/dist/url-state.js';

function withFakeDom(run) {
    const previousDocument = globalThis.document;
    function makeNode(tagName) {
        const attrs = new Map();
        const classes = new Set();
        const listeners = new Map();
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
        const classList = {
            add(...names) {
                for (const name of names) if (name) classes.add(name);
                syncClassAttr();
            },
            remove(...names) {
                for (const name of names) classes.delete(name);
                syncClassAttr();
            },
            toggle(name, force) {
                const active = force === undefined ? !classes.has(name) : force;
                if (active) classes.add(name);
                else classes.delete(name);
                syncClassAttr();
                return active;
            },
            contains(name) { return classes.has(name); },
        };
        return {
            tagName: tagName.toUpperCase(),
            dataset,
            classList,
            textContent: '',
            get className() { return attrs.get('class') ?? ''; },
            set className(value) {
                classes.clear();
                for (const part of String(value).split(/\s+/).filter(Boolean)) classes.add(part);
                syncClassAttr();
            },
            get href() { return attrs.get('href') ?? ''; },
            set href(value) { attrs.set('href', String(value)); },
            get title() { return attrs.get('title') ?? ''; },
            set title(value) { attrs.set('title', String(value)); },
            get target() { return attrs.get('target') ?? ''; },
            set target(value) { attrs.set('target', String(value)); },
            setAttribute(name, value) {
                attrs.set(name, String(value));
                if (name === 'class') {
                    classes.clear();
                    for (const part of String(value).split(/\s+/).filter(Boolean)) classes.add(part);
                }
            },
            getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
            hasAttribute(name) { return attrs.has(name); },
            removeAttribute(name) {
                attrs.delete(name);
                if (name === 'class') classes.clear();
            },
            addEventListener(type, fn) {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            children: [],
            append(...nodes) {
                this.children.push(...nodes);
            },
            dispatch(type, init = {}) {
                const event = {
                    type,
                    button: 0,
                    ctrlKey: false,
                    metaKey: false,
                    shiftKey: false,
                    altKey: false,
                    defaultPrevented: false,
                    preventDefault() { this.defaultPrevented = true; },
                    ...init,
                };
                for (const fn of listeners.get(type) ?? []) fn(event);
                return event;
            },
        };
    }
    globalThis.document = {createElement(tag) { return makeNode(tag); }};
    try {
        return run();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
}

test('parseUrlState defaults missing or unknown tabs to partidas and preserves extra query params', () => {
    assert.deepEqual(TABS, ['partidas', 'clubes', 'mis-reservas']);
    assert.equal(DEFAULT_TAB, 'partidas');
    assert.equal(isTabId('partidas'), true);
    assert.equal(isTabId('clubes'), true);
    assert.equal(isTabId('mis-reservas'), true);
    assert.equal(isTabId('reservas'), false);

    assert.deepEqual(parseUrlState(''), {tab: 'partidas', authMode: 'login', params: {}});
    assert.deepEqual(parseUrlState('?tab=desconocida'), {tab: 'partidas', authMode: 'login', params: {}});
    assert.deepEqual(parseUrlState('?tab=clubes&club=palermo&fecha=2026-12-01'), {
        tab: 'clubes',
        authMode: 'login',
        params: {club: 'palermo', fecha: '2026-12-01'},
    });
    assert.deepEqual(parseUrlState('?tab=mis-reservas&modo=registro'), {
        tab: 'mis-reservas',
        authMode: 'register',
        params: {},
    });
});

test('formatUrlSearch, tabHref, and authModeHref produce canonical relative query URLs', () => {
    assert.equal(tabHref('partidas'), '?tab=partidas');
    assert.equal(tabHref('clubes'), '?tab=clubes');
    assert.equal(tabHref('mis-reservas'), '?tab=mis-reservas');
    assert.equal(tabHref('clubes', {club: 'palermo', fecha: '2026-12-01', vacio: undefined}), '?tab=clubes&club=palermo&fecha=2026-12-01');

    assert.equal(authModeHref('login', 'clubes'), '?tab=clubes');
    assert.equal(authModeHref('register', 'clubes'), '?tab=clubes&modo=registro');
    assert.equal(authModeHref('register', 'clubes', {club: 'palermo'}), '?tab=clubes&modo=registro&club=palermo');

    assert.equal(formatUrlSearch({tab: 'partidas', authMode: 'login', params: {}}), '?tab=partidas');
    assert.equal(formatUrlSearch({tab: 'clubes', authMode: 'register', params: {localidad: 'palermo'}}), '?tab=clubes&modo=registro&localidad=palermo');
});

test('isPlainNavigationClick allows only unmodified left-clicks', () => {
    const plain = {button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false};
    assert.equal(isPlainNavigationClick(plain), true);
    for (const modifier of [
        {ctrlKey: true},
        {metaKey: true},
        {shiftKey: true},
        {altKey: true},
        {button: 1},
        {button: 2},
        {defaultPrevented: true},
    ]) {
        assert.equal(isPlainNavigationClick({...plain, ...modifier}), false, JSON.stringify(modifier));
    }
});

test('createNavWidget renders <a data-nav-widget> with active state and intercepts only plain left-clicks', () => {
    withFakeDom(() => {
        const navigated = [];
        const link = createNavWidget({
            href: '?tab=clubes',
            label: 'Clubes',
            active: true,
            className: 'tab-link',
            dataset: {tab: 'clubes'},
            onNavigate: href => navigated.push(href),
        });
        assert.equal(link.tagName, 'A');
        assert.equal(link.getAttribute('href'), '?tab=clubes');
        assert.equal(link.hasAttribute('data-nav-widget'), true);
        assert.equal(link.textContent, 'Clubes');
        assert.equal(link.dataset.tab, 'clubes');
        assert.equal(link.getAttribute('aria-current'), 'page');
        assert.equal(link.classList.contains('on'), true);
        assert.equal(link.classList.contains('tab-link'), true);

        const plainClick = link.dispatch('click');
        assert.equal(plainClick.defaultPrevented, true);
        assert.deepEqual(navigated, ['?tab=clubes']);

        for (const init of [{ctrlKey: true}, {metaKey: true}, {shiftKey: true}, {altKey: true}, {button: 1}, {button: 2}]) {
            const event = link.dispatch('click', init);
            assert.equal(event.defaultPrevented, false, JSON.stringify(init));
            assert.equal(navigated.length, 1, `should not intercept ${JSON.stringify(init)}`);
        }

        setNavWidgetActive(link, false);
        assert.equal(link.getAttribute('aria-current'), null);
        assert.equal(link.classList.contains('on'), false);
        setNavWidgetActive(link, true);
        assert.equal(link.getAttribute('aria-current'), 'page');
        assert.equal(link.classList.contains('on'), true);

        const disabled = createNavWidget({
            href: '?tab=partidas',
            label: 'Partidas',
            disabled: true,
            onNavigate: href => navigated.push(href),
        });
        assert.equal(disabled.getAttribute('aria-disabled'), 'true');
        const blocked = disabled.dispatch('click');
        assert.equal(blocked.defaultPrevented, true);
        assert.equal(navigated.length, 1);

        const richChild = document.createElement('span');
        richChild.textContent = 'Pádel Palermo';
        const richCard = createNavWidget({
            href: '?tab=clubes&club=palermo',
            label: 'Pádel Palermo',
            className: 'card tap',
            content: [richChild],
            onNavigate: href => navigated.push(href),
        });
        assert.equal(richCard.children.length, 1);
        assert.equal(richCard.children[0].textContent, 'Pádel Palermo');
        richCard.dispatch('click');
        assert.deepEqual(navigated, ['?tab=clubes', '?tab=clubes&club=palermo']);
    });
});

test('api client keeps session strictly in memory, passes verbatim backend error text, and handles logout and 401 expiry', async () => {
    const calls = [];
    const responses = [
        // 1. register success
        {status: 201, body: {token: 'tok-reg', expiresIn: 86400, user: {id: 'u1', usuario: 'ana'}}},
        // 2. callProcedure success
        {status: 200, body: [{provincia: 'caba', localidad: 'palermo', nombre: 'Palermo'}]},
        // 3. logout
        {status: 204},
        // 4. duplicate username 409 with codigo
        {status: 409, body: {error: 'Ese nombre de usuario ya está en uso.', codigo: 'usuario_existente'}},
        // 5. validation 400 with problems — must keep verbatim backend error!
        {status: 400, body: {
            error: 'contrasena: type.password',
            codigo: 'parametros_invalidos',
            problems: [{field: 'contrasena', messageKey: 'type.password', severity: 'blocking'}],
        }},
        // 6. login 401 — must NOT trigger onSessionExpired!
        {status: 401, body: {error: 'No existe usuario con esas credenciales.'}},
        // 7. login success
        {status: 200, body: {token: 'tok-login', expiresIn: 86400, user: {id: 'u1', usuario: 'ana'}}},
        // 7b. getReservationWindow success
        {status: 200, body: {desde: '2026-11-29', hasta: '2026-12-13'}},
        // 8. procedure 401 — MUST clear session and trigger onSessionExpired!
        {status: 401, body: {error: 'La sesión venció o no es válida.', codigo: 'sin_sesion'}},
    ];
    let expiredCount = 0;
    const fakeFetch = async (url, init) => {
        calls.push({url: String(url), init});
        const next = responses.shift();
        assert.ok(next, `Unexpected fetch call to ${url}`);
        return new Response(
            next.body === undefined ? null : JSON.stringify(next.body),
            {
                status: next.status,
                headers: next.body === undefined ? {} : {'Content-Type': 'application/json'},
            },
        );
    };

    const api = createApiClient({
        fetch: fakeFetch,
        onSessionExpired: () => { expiredCount++; },
    });

    assert.equal(api.isAuthenticated(), false);
    assert.equal(api.getUser(), null);

    // 1. Register stores session in memory.
    const regSession = await api.register('ana', 'clave_super_segura_2026');
    assert.equal(regSession.user.usuario, 'ana');
    assert.equal(api.isAuthenticated(), true);
    assert.deepEqual(api.getUser(), {id: 'u1', usuario: 'ana'});
    assert.equal(calls[0].url, '/api/auth/register');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.cache, 'no-store');
    assert.deepEqual(JSON.parse(calls[0].init.body), {usuario: 'ana', contrasena: 'clave_super_segura_2026'});

    // 2. Procedure call sends Bearer token and JSON body.
    const localidades = await api.callProcedure('listar_localidades');
    assert.deepEqual(localidades, [{provincia: 'caba', localidad: 'palermo', nombre: 'Palermo'}]);
    assert.equal(calls[1].url, '/api/procedimientos/listar_localidades');
    assert.equal(calls[1].init.headers.Authorization, 'Bearer tok-reg');
    assert.equal(calls[1].init.body, '{}');

    // 3. Logout clears session in memory.
    await api.logout();
    assert.equal(api.isAuthenticated(), false);
    assert.equal(api.getSession(), null);
    assert.equal(calls[2].url, '/api/auth/logout');
    assert.equal(calls[2].init.headers.Authorization, 'Bearer tok-reg');

    // 4. Duplicate username exposes backend error verbatim + codigo + status.
    await assert.rejects(
        () => api.register('ana', 'clave_super_segura_2026'),
        err => err instanceof ApiRequestError
            && err.status === 409
            && err.message === 'Ese nombre de usuario ya está en uso.'
            && err.codigo === 'usuario_existente',
    );

    // 5. Validation error with problems still exposes backend error verbatim.
    await assert.rejects(
        () => api.register('ana', 'corta'),
        err => err instanceof ApiRequestError
            && err.status === 400
            && err.message === 'contrasena: type.password'
            && err.codigo === 'parametros_invalidos'
            && err.problems.length === 1,
    );

    // 6. Login 401 exposes backend error verbatim without firing session-expired.
    await assert.rejects(
        () => api.login('ana', 'incorrecta'),
        err => err instanceof ApiRequestError
            && err.status === 401
            && err.message === 'No existe usuario con esas credenciales.',
    );
    assert.equal(expiredCount, 0);

    // 7. Login succeeds and sets session.
    const loginSession = await api.login('ana', 'clave_super_segura_2026');
    assert.equal(loginSession.token, 'tok-login');
    assert.equal(api.isAuthenticated(), true);

    // 7b. getReservationWindow calls POST /api/procedimientos/ventana_de_reserva with Bearer token.
    const win = await api.getReservationWindow();
    assert.deepEqual(win, {desde: '2026-11-29', hasta: '2026-12-13'});
    assert.equal(calls.at(-1).url, '/api/procedimientos/ventana_de_reserva');
    assert.equal(calls.at(-1).init.method, 'POST');
    assert.equal(calls.at(-1).init.body, '{}');
    assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer tok-login');

    // 8. 401 on protected endpoint clears session and notifies onSessionExpired.
    await assert.rejects(
        () => api.callProcedure('mis_reservas'),
        err => err instanceof ApiRequestError
            && err.status === 401
            && err.message === 'La sesión venció o no es válida.'
            && err.codigo === 'sin_sesion',
    );
    assert.equal(api.isAuthenticated(), false);
    assert.equal(expiredCount, 1);
});

test('api client clears session even when logout fails and falls back cleanly on non-JSON server error', async () => {
    const responses = [
        new Response(JSON.stringify({token: 't1', expiresIn: 86400, user: {id: 'u1', usuario: 'leo'}}), {
            status: 200,
            headers: {'Content-Type': 'application/json'},
        }),
        new Response('Bad Gateway', {status: 502, headers: {'Content-Type': 'text/plain'}}),
    ];
    const api = createApiClient({
        fetch: async () => {
            const next = responses.shift();
            assert.ok(next);
            return next;
        },
    });
    await api.login('leo', 'clave_super_segura_2026');
    assert.equal(api.isAuthenticated(), true);
    await assert.rejects(
        () => api.logout(),
        err => err instanceof ApiRequestError && err.status === 502 && err.message === 'Error del servidor (HTTP 502).',
    );
    assert.equal(api.isAuthenticated(), false);
});

test('formatHorario collapses consecutive days with matching hours and formats closed days', () => {
    assert.equal(formatHorario([]), 'Lun a Dom cerrado');

    assert.equal(
        formatHorario([
            {dia_semana: 6, apertura: '08:00', cierre: '24:00'},
            {dia_semana: 1, apertura: '08:00', cierre: '24:00'},
            {dia_semana: 2, apertura: '08:00', cierre: '24:00'},
            {dia_semana: 3, apertura: '08:00', cierre: '24:00'},
            {dia_semana: 4, apertura: '08:00', cierre: '24:00'},
            {dia_semana: 5, apertura: '08:00', cierre: '24:00'},
        ]),
        'Lun a Sáb 8 a 24 · Dom cerrado',
    );

    assert.equal(
        formatHorario([
            {dia_semana: 1, apertura: '09:00', cierre: '23:00'},
            {dia_semana: 2, apertura: '09:00', cierre: '23:00'},
            {dia_semana: 3, apertura: '09:00', cierre: '23:00'},
            {dia_semana: 4, apertura: '09:00', cierre: '23:00'},
            {dia_semana: 5, apertura: '09:00', cierre: '23:00'},
            {dia_semana: 6, apertura: '09:00', cierre: '22:00'},
            {dia_semana: 7, apertura: '09:00', cierre: '22:00'},
        ]),
        'Lun a Vie 9 a 23 · Sáb a Dom 9 a 22',
    );

    assert.equal(
        formatHorario([
            {dia_semana: 1, apertura: '08:30', cierre: '23:30'},
            {dia_semana: 2, apertura: '08:30', cierre: '23:30'},
            {dia_semana: 3, apertura: '08:30', cierre: '23:30'},
            {dia_semana: 4, apertura: '08:30', cierre: '23:30'},
            {dia_semana: 5, apertura: '08:30', cierre: '23:30'},
            {dia_semana: 6, apertura: '09:00', cierre: '21:00'},
            {dia_semana: 7, apertura: '09:00', cierre: '21:00'},
        ]),
        'Lun a Vie 8:30 a 23:30 · Sáb a Dom 9 a 21',
    );

    assert.equal(
        formatHorario([
            {dia_semana: 1, apertura: '10:00', cierre: '20:00'},
            {dia_semana: 3, apertura: '10:00', cierre: '20:00'},
        ]),
        'Lun 10 a 20 · Mar cerrado · Mié 10 a 20 · Jue a Dom cerrado',
    );
});

test('date and block helpers format dates as dates, cross month/year boundaries, and compute valid start times', () => {
    assert.deepEqual(formatFechaTile('2026-11-25'), {dow: 'MIÉ', day: '25', month: 'NOV'});
    assert.equal(formatFechaCorta('2026-11-25'), 'Mié 25 nov');
    assert.equal(formatFechaLarga('2026-11-25'), 'Miércoles 25 de noviembre');

    assert.deepEqual(dateRange('2026-12-30', '2027-01-02'), [
        '2026-12-30',
        '2026-12-31',
        '2027-01-01',
        '2027-01-02',
    ]);

    assert.equal(formatRango('19:00', 2), '19:00 – 20:00');
    assert.equal(formatRango('23:00', 2), '23:00 – 24:00');
    assert.equal(formatRango('19:30', 3), '19:30 – 21:00');

    const blocks = [
        {hora: '18:00', libre: true},
        {hora: '18:30', libre: true},
        {hora: '19:00', libre: true},
        {hora: '19:30', libre: false},
        {hora: '20:00', libre: true},
        {hora: '20:30', libre: true},
    ];
    assert.deepEqual(computeValidStarts(blocks, 2), ['18:00', '18:30', '20:00']);
    assert.deepEqual(computeValidStarts(blocks, 3), ['18:00']);
    assert.deepEqual(computeValidStarts(blocks, 4), []);

    assert.equal(formatDuracion(2), '1 h');
    assert.equal(formatDuracion(3), '1 h 30');
    assert.equal(formatDuracion(4), '2 h');
    assert.equal(formatDuracion(5), '150 min');

    assert.equal(playerInitials('ana'), 'AN');
    assert.equal(playerInitials('juan_perez'), 'JP');
    assert.equal(playerInitials('maria.gomez'), 'MG');
});

test('createClubesTab renders locality selector, club list, and club blocks with nav widgets and onSelectFreeBlock hook', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    withFakeDom(() => {
        // Fake DOM node enhancement for container tree queries.
    });

    const previousDocument = globalThis.document;
    function createDomNode(tagName) {
        const attrs = new Map();
        const classes = new Set();
        const listeners = new Map();
        const children = [];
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
            textContent: '',
            value: '',
            disabled: false,
            type: '',
            selected: false,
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
                    children.push(typeof item === 'string' ? {tagName: '#TEXT', textContent: item, children: []} : item);
                }
            },
            replaceChildren(...items) {
                children.length = 0;
                node.append(...items);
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
                    ctrlKey: false,
                    metaKey: false,
                    shiftKey: false,
                    altKey: false,
                    defaultPrevented: false,
                    preventDefault() { this.defaultPrevented = true; },
                    ...init,
                };
                for (const fn of listeners.get(type) ?? []) fn(event);
                return event;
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

    globalThis.document = {createElement(tag) { return createDomNode(tag); }};
    return (async () => {
        try {
            const navigated = [];
            const selections = [];
            const apiCalls = [];
            const mockApi = {
                getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
                getUser: () => ({id: 'u1', usuario: 'ana'}),
                isAuthenticated: () => true,
                clearSession: () => {},
                register: async () => { throw new Error('unused'); },
                login: async () => { throw new Error('unused'); },
                logout: async () => {},
                async getReservationWindow() {
                    apiCalls.push(['window']);
                    return {desde: '2026-11-29', hasta: '2026-12-01'};
                },
                async callProcedure(name, params) {
                    apiCalls.push([name, params]);
                    if (name === 'listar_localidades') {
                        return [
                            {provincia: 'caba', nombre_provincia: 'Ciudad Autónoma de Buenos Aires', localidad: 'palermo', nombre: 'Palermo'},
                        ];
                    }
                    if (name === 'listar_clubes') {
                        return [
                            {
                                club: 'palermo',
                                nombre: 'Pádel Palermo',
                                canchas: [{cancha: 1, nombre: 'Cancha 1'}],
                                horario: [{dia_semana: 1, apertura: '08:00', cierre: '24:00'}],
                            },
                        ];
                    }
                    if (name === 'ver_club') {
                        return {
                            club: 'palermo',
                            nombre: 'Pádel Palermo',
                            horario: {apertura: '18:00', cierre: '20:00'},
                            canchas: [{
                                cancha: 1,
                                nombre: 'Cancha 1',
                                bloques: [
                                    {hora: '18:00', libre: false},
                                    {hora: '18:30', libre: true},
                                    {hora: '19:00', libre: true},
                                    {hora: '19:30', libre: true},
                                ],
                            }],
                        };
                    }
                    throw new Error(`Unexpected procedure ${name}`);
                },
            };

            const tab = createClubesTab({
                onSelectFreeBlock: selection => selections.push(selection),
            });

            // 1. Clubes list screen.
            const listContainer = createDomNode('div');
            const cleanupList = tab.render(listContainer, {
                api: mockApi,
                user: {id: 'u1', usuario: 'ana'},
                urlState: parseState('?tab=clubes'),
                navigate: href => navigated.push(href),
                createNav: opts => {
                    const link = createDomNode('a');
                    link.setAttribute('href', opts.href);
                    link.dataset['navWidget'] = '';
                    if (opts.content) link.append(...opts.content);
                    else link.textContent = opts.label;
                    link.addEventListener('click', e => { e.preventDefault(); opts.onNavigate(opts.href, e); });
                    return link;
                },
            });
            await flush();
            await flush();

            const cards = listContainer.findAll(n => n.tagName === 'A' && n.hasAttribute('data-nav-widget'));
            assert.equal(cards.length, 1);
            assert.equal(cards[0].getAttribute('href'), '?tab=clubes&provincia=caba&localidad=palermo&club=palermo');
            cleanupList?.();

            // 2. Club detail screen + clicking a free block invokes onSelectFreeBlock.
            const detailContainer = createDomNode('div');
            const cleanupDetail = tab.render(detailContainer, {
                api: mockApi,
                user: {id: 'u1', usuario: 'ana'},
                urlState: parseState('?tab=clubes&provincia=caba&localidad=palermo&club=palermo&fecha=2026-11-30'),
                navigate: href => navigated.push(href),
                createNav: opts => {
                    const link = createDomNode('a');
                    link.setAttribute('href', opts.href);
                    link.dataset['navWidget'] = '';
                    if (opts.content) link.append(...opts.content);
                    else link.textContent = opts.label;
                    link.addEventListener('click', e => { e.preventDefault(); opts.onNavigate(opts.href, e); });
                    return link;
                },
            });
            await flush();
            await flush();

            const slots = detailContainer.findAll(n => n.tagName === 'BUTTON' && n.dataset?.slotHora !== undefined);
            assert.equal(slots.length, 4);
            assert.equal(slots[0].disabled, true); // 18:00 occupied
            assert.equal(slots[1].disabled, false); // 18:30 free for 1 h
            assert.equal(slots[2].disabled, false); // 19:00 free for 1 h
            assert.equal(slots[3].disabled, true); // 19:30 cannot fit 1 h before 20:00

            slots[1].dispatch('click');
            assert.deepEqual(selections, [{
                club: 'palermo',
                nombreClub: 'Pádel Palermo',
                cancha: 1,
                nombreCancha: 'Cancha 1',
                fecha: '2026-11-30',
                horaInicio: '18:30',
                bloques: 2,
            }]);
            cleanupDetail?.();
        } finally {
            if (previousDocument === undefined) delete globalThis.document;
            else globalThis.document = previousDocument;
        }
    })();
});

function createRichFakeDom() {
    function makeNode(tagName) {
        const attrs = new Map();
        const classes = new Set();
        const listeners = new Map();
        const children = [];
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
            textContent: '',
            value: '',
            disabled: false,
            hidden: false,
            type: '',
            selected: false,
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
                    children.push(typeof item === 'string' ? {tagName: '#TEXT', textContent: item, children: []} : item);
                }
            },
            replaceChildren(...items) {
                children.length = 0;
                node.append(...items);
            },
            addEventListener(type, fn) {
                const list = listeners.get(type) ?? [];
                list.push(fn);
                listeners.set(type, list);
            },
            dispatch(type, init = {}) {
                const event = {
                    type,
                    target: node,
                    button: 0,
                    ctrlKey: false,
                    metaKey: false,
                    shiftKey: false,
                    altKey: false,
                    defaultPrevented: false,
                    preventDefault() { this.defaultPrevented = true; },
                    ...init,
                };
                for (const fn of listeners.get(type) ?? []) fn(event);
                return event;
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
            textAll() {
                if (node.children.length === 0) return node.textContent;
                return node.children.map(c => c.textAll ? c.textAll() : c.textContent).join(' ');
            },
        };
        return node;
    }
    const docListeners = new Map();
    const doc = {
        createElement(tag) { return makeNode(tag); },
        addEventListener(type, fn) {
            const list = docListeners.get(type) ?? [];
            list.push(fn);
            docListeners.set(type, list);
        },
        removeEventListener(type, fn) {
            const list = docListeners.get(type) ?? [];
            docListeners.set(type, list.filter(f => f !== fn));
        },
        dispatch(type, init = {}) {
            for (const fn of docListeners.get(type) ?? []) fn(init);
        },
    };
    return {makeNode, doc};
}

test('openBookingSheet supports court switching, error display, reservar confirmation, and #26 onOpenPartida hook', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const previousDocument = globalThis.document;
    const {makeNode, doc} = createRichFakeDom();
    globalThis.document = doc;
    try {
        const overlay = makeNode('div');
        const calls = [];
        const closed = [];
        const reservedEvents = [];
        let failOnce = true;
        const mockApi = {
            getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
            getUser: () => ({id: 'u1', usuario: 'ana'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            register: async () => { throw new Error('unused'); },
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getReservationWindow: async () => ({desde: '2026-11-30', hasta: '2026-12-14'}),
            async callProcedure(name, params) {
                calls.push([name, params]);
                if (failOnce) {
                    failOnce = false;
                    throw new ApiRequestError(409, 'Ese horario ya está ocupado.', 'horario_ocupado');
                }
                return {
                    club: params.club,
                    cancha: params.cancha,
                    fecha: params.fecha,
                    hora_inicio: params.hora_inicio,
                };
            },
        };

        const openedPartidas = [];
        openBookingSheet(overlay, {
            api: mockApi,
            request: {
                club: 'palermo',
                nombreClub: 'Pádel Palermo',
                cancha: 1,
                nombreCancha: 'Cancha 1',
                fecha: '2026-12-01',
                horaInicio: '19:00',
                bloques: 3,
                freeCanchas: [
                    {cancha: 1, nombre: 'Cancha 1'},
                    {cancha: 2, nombre: 'Cancha 2'},
                ],
            },
            onReserved: r => reservedEvents.push(r),
            onOpenPartida: async r => { openedPartidas.push(r); },
            onClose: res => closed.push(res),
        });

        // Switch court to Cancha 2
        const c2Btn = overlay.findAll(n => n.dataset?.sheetCancha === '2')[0];
        assert.ok(c2Btn);
        c2Btn.dispatch('click');
        assert.equal(overlay.findAll(n => n.dataset?.sheetCancha === '2')[0].classList.contains('on'), true);

        // First submit fails -> shows verbatim backend error
        overlay.findAll(n => n.dataset?.sheetConfirm !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        const errEl = overlay.findAll(n => n.dataset?.sheetError !== undefined)[0];
        assert.equal(errEl.hidden, false);
        assert.equal(errEl.textContent, 'Ese horario ya está ocupado.');
        assert.equal(closed.length, 0);

        // Second submit succeeds -> Reserva confirmada with Abrir Partida hook
        overlay.findAll(n => n.dataset?.sheetConfirm !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.deepEqual(calls[1], ['reservar', {
            club: 'palermo',
            cancha: 2,
            fecha: '2026-12-01',
            hora_inicio: '19:00',
            bloques: 3,
        }]);
        assert.equal(reservedEvents.length, 1);
        assert.equal(reservedEvents[0].cancha, 2);
        assert.equal(overlay.findAll(n => n.dataset?.bookingSheet === 'hecha').length, 1);

        // Trigger #26 Abrir Partida hook -> transitions to Partida abierta
        overlay.findAll(n => n.dataset?.sheetOpenPartida !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.equal(openedPartidas.length, 1);
        assert.equal(overlay.findAll(n => n.dataset?.bookingSheet === 'partida').length, 1);

        // Click Listo -> closes sheet and reports reserved + openedPartida
        overlay.findAll(n => n.dataset?.sheetDone !== undefined)[0].dispatch('click');
        assert.deepEqual(closed, [{reserved: true, openedPartida: true}]);
        assert.equal(overlay.children.length, 0);
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test('createMisReservasTab renders propias and unidas, handles 2-step cancel confirmation, and exposes #26 hooks', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const previousDocument = globalThis.document;
    const {makeNode, doc} = createRichFakeDom();
    globalThis.document = doc;
    try {
        const container = makeNode('div');
        const calls = [];
        const opened = [];
        const left = [];
        let propias = [
            {
                club: 'palermo',
                cancha: 1,
                fecha: '2026-11-30',
                hora_inicio: '20:00',
                bloques: 2,
                nombre_club: 'Pádel Palermo',
                nombre_cancha: 'Cancha 1',
                partida: null,
            },
            {
                club: 'hollywood',
                cancha: 2,
                fecha: '2026-12-01',
                hora_inicio: '19:00',
                bloques: 3,
                nombre_club: 'Hollywood Pádel',
                nombre_cancha: 'Cancha Techo',
                partida: {jugadores: ['ana', 'bruno']},
            },
        ];
        const unidas = [
            {
                club: 'olivos',
                cancha: 1,
                fecha: '2026-12-03',
                hora_inicio: '21:00',
                bloques: 2,
                nombre_club: 'Olivos Pádel Club',
                nombre_cancha: 'Cancha 1',
                creador: 'carla',
                jugadores: ['carla', 'ana', 'diego'],
            },
        ];
        const mockApi = {
            getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
            getUser: () => ({id: 'u1', usuario: 'ana'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            register: async () => { throw new Error('unused'); },
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getReservationWindow: async () => ({desde: '2026-11-30', hasta: '2026-12-14'}),
            async callProcedure(name, params) {
                calls.push([name, params]);
                if (name === 'mis_reservas') return {propias, unidas};
                if (name === 'cancelar_reserva') {
                    propias = propias.filter(r => !(r.club === params.club && r.cancha === params.cancha && r.fecha === params.fecha && r.hora_inicio === params.hora_inicio));
                    return {};
                }
                throw new Error(`Unexpected procedure ${name}`);
            },
        };

        const tab = createMisReservasTab({
            onOpenPartida: async r => { opened.push(r); },
            onLeavePartida: async p => { left.push(p); },
        });
        const cleanup = tab.render(container, {
            api: mockApi,
            user: {id: 'u1', usuario: 'ana'},
            urlState: parseState('?tab=mis-reservas'),
            navigate: () => {},
            createNav: () => makeNode('a'),
        });
        await flush();
        await flush();

        assert.equal(container.findAll(n => n.dataset?.reservaPropia !== undefined).length, 2);
        assert.equal(container.findAll(n => n.dataset?.partidaUnida !== undefined).length, 1);

        // Abrir Partida hook on reservation without partida
        container.findAll(n => n.dataset?.abrirPartida !== undefined)[0].dispatch('click');
        await flush();
        assert.equal(opened.length, 1);
        assert.equal(opened[0].club, 'palermo');

        // Salir hook on joined partida
        container.findAll(n => n.dataset?.salirPartida !== undefined)[0].dispatch('click');
        await flush();
        assert.equal(left.length, 1);
        assert.equal(left[0].club, 'olivos');

        // 2-step Cancelar Reserva on second reservation (with partida)
        container.findAll(n => n.dataset?.cancelarPedir !== undefined)[1].dispatch('click');
        assert.equal(container.findAll(n => n.dataset?.cancelarAviso !== undefined).length, 1);
        container.findAll(n => n.dataset?.cancelarConfirmar !== undefined)[0].dispatch('click');
        await flush();
        await flush();

        assert.ok(calls.some(([name, p]) => name === 'cancelar_reserva' && p.club === 'hollywood' && p.cancha === 2));
        assert.equal(container.findAll(n => n.dataset?.reservaPropia !== undefined).length, 1);
        cleanup?.();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test('createPartidasTab renders locality selector, day filter, Partida cards with context actions, and renderTopSlot', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const previousDocument = globalThis.document;
    const {makeNode, doc} = createRichFakeDom();
    globalThis.document = doc;
    try {
        const container = makeNode('div');
        const calls = [];
        const navigated = [];
        let failNextUnirse = false;

        let partidas = [
            {
                club: 'palermo',
                cancha: 1,
                fecha: '2026-11-30',
                hora_inicio: '20:00',
                bloques: 2,
                nombre_club: 'Pádel Palermo',
                nombre_cancha: 'Cancha 1',
                jugadores: ['ana', 'bruno'],
            },
            {
                club: 'hollywood',
                cancha: 2,
                fecha: '2026-12-01',
                hora_inicio: '19:00',
                bloques: 3,
                nombre_club: 'Hollywood Pádel',
                nombre_cancha: 'Cancha Techo',
                jugadores: ['carla', 'ana'],
            },
            {
                club: 'palermo',
                cancha: 2,
                fecha: '2026-12-02',
                hora_inicio: '21:00',
                bloques: 2,
                nombre_club: 'Pádel Palermo',
                nombre_cancha: 'Cancha 2',
                jugadores: ['diego'],
            },
        ];

        const mockApi = {
            getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
            getUser: () => ({id: 'u1', usuario: 'ana'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            register: async () => { throw new Error('unused'); },
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getReservationWindow: async () => ({desde: '2026-11-30', hasta: '2026-12-14'}),
            async callProcedure(name, params) {
                calls.push([name, params]);
                if (name === 'listar_localidades') {
                    return [
                        {provincia: 'caba', nombre_provincia: 'CABA', localidad: 'palermo', nombre: 'Palermo'},
                        {provincia: 'pba', nombre_provincia: 'PBA', localidad: 'vicente_lopez', nombre: 'Vicente López'},
                    ];
                }
                if (name === 'listar_partidas_abiertas') {
                    return params.fecha
                        ? partidas.filter(p => p.fecha === params.fecha)
                        : partidas;
                }
                if (name === 'unirse') {
                    if (failNextUnirse) {
                        failNextUnirse = false;
                        throw new ApiRequestError(409, 'Esa Partida ya tiene 4 Jugadores.', 'partida_llena');
                    }
                    partidas = partidas.map(p => (
                        p.club === params.club && p.cancha === params.cancha && p.fecha === params.fecha && p.hora_inicio === params.hora_inicio
                            ? {...p, jugadores: [...p.jugadores, 'ana']}
                            : p
                    ));
                    return {};
                }
                if (name === 'salir') {
                    partidas = partidas.map(p => (
                        p.club === params.club && p.cancha === params.cancha && p.fecha === params.fecha && p.hora_inicio === params.hora_inicio
                            ? {...p, jugadores: p.jugadores.filter(j => j !== 'ana')}
                            : p
                    ));
                    return {};
                }
                throw new Error(`Unexpected procedure ${name}`);
            },
        };

        const tab = createPartidasTab({
            renderTopSlot: top => {
                const cta = doc.createElement('button');
                cta.dataset.customCta = '1';
                cta.textContent = 'Reservar una Cancha';
                top.append(cta);
            },
        });

        const makeContext = search => ({
            api: mockApi,
            user: {id: 'u1', usuario: 'ana'},
            urlState: parseState(search),
            navigate: href => navigated.push(href),
            createNav: opts => {
                const a = doc.createElement('a');
                a.href = opts.href;
                if (opts.className) a.className = opts.className;
                if (opts.active) a.setAttribute('aria-current', 'page');
                if (opts.dataset) {
                    for (const [k, v] of Object.entries(opts.dataset)) a.dataset[k] = v;
                }
                if (opts.content) a.append(...opts.content);
                else a.textContent = opts.label;
                a.addEventListener('click', ev => {
                    ev.preventDefault();
                    opts.onNavigate(opts.href);
                });
                return a;
            },
        });

        const cleanup = tab.render(container, makeContext('?tab=partidas'));
        await flush();
        await flush();

        // Top slot + <h1>Partidas</h1> + locality selector + Todas + 15 window days + 3 cards
        assert.equal(container.findAll(n => n.tagName === 'H1')[0]?.textContent, 'Partidas');
        assert.equal(container.findAll(n => n.dataset?.customCta === '1').length, 1);
        assert.equal(container.findAll(n => n.dataset?.partidasLocalidad !== undefined).length, 1);
        assert.equal(container.findAll(n => n.dataset?.partidasDate !== undefined).length, 16);
        assert.equal(container.findAll(n => n.dataset?.partidasDate === 'todas')[0].getAttribute('aria-current'), 'page');
        assert.equal(container.findAll(n => n.dataset?.partidaCard !== undefined).length, 3);

        // Card 1: ana is creator -> Sos el creador (no unirse/salir buttons)
        const cards = container.findAll(n => n.dataset?.partidaCard !== undefined);
        assert.equal(cards[0].findAll(n => n.dataset?.partidaEstado === 'creador')[0]?.textContent, 'Sos el creador');
        assert.equal(cards[0].findAll(n => n.dataset?.partidaUnirse !== undefined).length, 0);

        // Card 2: ana is joined -> Estás anotado + Salir
        assert.equal(cards[1].findAll(n => n.dataset?.partidaEstado === 'anotado')[0]?.textContent, 'Estás anotado');
        assert.equal(cards[1].findAll(n => n.dataset?.partidaSalir !== undefined).length, 1);

        // Card 3: ana not joined -> Unirme
        const unirseBtn = cards[2].findAll(n => n.dataset?.partidaUnirse !== undefined)[0];
        assert.ok(unirseBtn);

        // Error on unirse renders inline verbatim error on the card
        failNextUnirse = true;
        unirseBtn.dispatch('click');
        await flush();
        await flush();
        assert.equal(
            container.findAll(n => n.dataset?.partidaError !== undefined)[0]?.textContent,
            'Esa Partida ya tiene 4 Jugadores.',
        );

        // Successful unirse reloads list and switches Card 3 to Estás anotado + Salir
        container.findAll(n => n.dataset?.partidaUnirse !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.ok(calls.some(([n, p]) => n === 'unirse' && p.club === 'palermo' && p.cancha === 2));
        const updatedCard3 = container.findAll(n => n.dataset?.partidaCard !== undefined)[2];
        assert.equal(updatedCard3.findAll(n => n.dataset?.partidaEstado === 'anotado').length, 1);

        // Salir on Card 2 reloads list and switches Card 2 to Unirme
        container.findAll(n => n.dataset?.partidaSalir !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.ok(calls.some(([n, p]) => n === 'salir' && p.club === 'hollywood'));
        const updatedCard2 = container.findAll(n => n.dataset?.partidaCard !== undefined)[1];
        assert.equal(updatedCard2.findAll(n => n.dataset?.partidaUnirse !== undefined).length, 1);

        // Changing locality updates URL state
        const select = container.findAll(n => n.dataset?.partidasLocalidad !== undefined)[0];
        select.value = 'pba\u0000vicente_lopez';
        select.dispatch('change');
        assert.deepEqual(navigated, ['?tab=partidas&provincia=pba&localidad=vicente_lopez']);

        // Day filter renders only matching date when ?fecha is set in URL
        cleanup?.();
        const filteredCleanup = tab.render(container, makeContext('?tab=partidas&provincia=caba&localidad=palermo&fecha=2026-12-01'));
        await flush();
        await flush();
        assert.equal(container.findAll(n => n.dataset?.partidasDate === '2026-12-01')[0].getAttribute('aria-current'), 'page');
        assert.equal(container.findAll(n => n.dataset?.partidaCard !== undefined).length, 1);
        filteredCleanup?.();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test('mountSearchFlow renders CTA summary, 3-step search calendar/franja/duration, single-option skip, and clears hour on earlier step change', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const previousDocument = globalThis.document;
    const {makeNode, doc} = createRichFakeDom();
    globalThis.document = doc;
    try {
        const container = makeNode('div');
        const calls = [];
        const selections = [];
        const mockApi = {
            getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
            getUser: () => ({id: 'u1', usuario: 'ana'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            register: async () => { throw new Error('unused'); },
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getReservationWindow: async () => ({desde: '2026-11-30', hasta: '2026-12-14'}),
            async callProcedure(name, params) {
                calls.push([name, params]);
                if (name === 'listar_localidades') {
                    return [
                        {provincia: 'caba', nombre_provincia: 'CABA', localidad: 'palermo', nombre: 'Palermo'},
                        {provincia: 'pba', nombre_provincia: 'PBA', localidad: 'vicente_lopez', nombre: 'Vicente López'},
                    ];
                }
                if (name === 'buscar_horarios') {
                    if (params.hora_desde === '18:00') {
                        return [];
                    }
                    return [
                        {
                            hora: '14:00',
                            opciones: [
                                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 1, nombre_cancha: 'Cancha 1'},
                            ],
                        },
                        {
                            hora: '15:00',
                            opciones: [
                                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 1, nombre_cancha: 'Cancha 1'},
                                {club: 'palermo', nombre_club: 'Pádel Palermo', cancha: 2, nombre_cancha: 'Cancha 2'},
                                {club: 'hollywood', nombre_club: 'Hollywood Pádel', cancha: 1, nombre_cancha: 'Cancha Central'},
                            ],
                        },
                    ];
                }
                throw new Error(`Unexpected procedure ${name}`);
            },
        };

        const state = createSearchFlowState();
        const controller = mountSearchFlow(container, {
            api: mockApi,
            state,
            onSelectFreeBlock: sel => selections.push(sel),
        });

        const cta = container.findAll(n => n.dataset?.searchCta !== undefined)[0];
        assert.ok(cta);
        assert.match(cta.textAll(), /Reservar una Cancha/);
        assert.match(cta.textAll(), /Elegí dónde y cuándo/);

        // Open Step 1.
        cta.dispatch('click');
        await flush();
        await flush();

        const modal1 = container.findAll(n => n.dataset?.searchModal !== undefined)[0];
        assert.equal(modal1.dataset.searchModal, '1');
        const enabledDays = container.findAll(n => n.dataset?.searchDay !== undefined);
        const disabledDays = container.findAll(n => n.dataset?.searchDayOff !== undefined);
        assert.equal(enabledDays.length, 15);
        assert.equal(enabledDays[0].dataset.searchDay, '2026-11-30');
        assert.equal(enabledDays.at(-1).dataset.searchDay, '2026-12-14');
        assert.ok(enabledDays[0].textAll().includes('HOY'));
        assert.ok(disabledDays.every(d => d.disabled === true));

        // Select a day -> advances to Step 2 and runs buscar_horarios.
        enabledDays[1].dispatch('click');
        await flush();
        await flush();

        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '2');
        assert.match(cta.textAll(), /Palermo · Mar 1 dic · Cualquier hora · 1 h/);

        // Filter to Noche (18:00..24:00) -> empty state with Cambiar de día button.
        container.findAll(n => n.dataset?.searchFranja === 'noche')[0].dispatch('click');
        await flush();
        await flush();
        const nightCall = calls.filter(([n]) => n === 'buscar_horarios').at(-1)[1];
        assert.equal(nightCall.hora_desde, '18:00');
        assert.equal(nightCall.hora_hasta, '24:00');
        const emptyNodes = container.findAll(n => n.dataset?.searchEmpty !== undefined);
        assert.equal(emptyNodes.length, 1);
        assert.equal(emptyNodes[0].textContent, 'No hay horarios libres. Probá otro horario u otro día.');
        assert.equal(container.findAll(n => n.dataset?.searchChangeDay !== undefined).length, 1);

        // Switch to Tarde (12:00..18:00) + 1 h 30 (bloques: 3).
        container.findAll(n => n.dataset?.searchFranja === 'tarde')[0].dispatch('click');
        await flush();
        container.findAll(n => n.dataset?.searchDuracion === '3')[0].dispatch('click');
        await flush();
        await flush();
        const tardeCall = calls.filter(([n]) => n === 'buscar_horarios').at(-1)[1];
        assert.equal(tardeCall.hora_desde, '12:00');
        assert.equal(tardeCall.hora_hasta, '18:00');
        assert.equal(tardeCall.bloques, 3);
        assert.match(cta.textAll(), /Palermo · Mar 1 dic · Tarde · 1 h 30/);

        // Single-option start time (14:00) skips Step 3 straight to onSelectFreeBlock!
        container.findAll(n => n.dataset?.searchHora === '14:00')[0].dispatch('click');
        assert.equal(selections.length, 1);
        assert.deepEqual(selections[0], {
            club: 'palermo',
            nombreClub: 'Pádel Palermo',
            cancha: 1,
            nombreCancha: 'Cancha 1',
            fecha: '2026-12-01',
            horaInicio: '14:00',
            bloques: 3,
        });
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '2');

        // Multi-option start time (15:00) advances to Step 3.
        container.findAll(n => n.dataset?.searchHora === '15:00')[0].dispatch('click');
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '3');
        assert.equal(state.hora, '15:00');

        // Clicking "Me da igual" picks first option and passes freeCanchas for that club.
        container.findAll(n => n.dataset?.searchIgual !== undefined)[0].dispatch('click');
        assert.equal(selections.length, 2);
        assert.equal(selections[1].club, 'palermo');
        assert.equal(selections[1].cancha, 1);
        assert.deepEqual(selections[1].freeCanchas, [
            {cancha: 1, nombre: 'Cancha 1'},
            {cancha: 2, nombre: 'Cancha 2'},
        ]);

        // Go back to Step 2 and change duration -> clears chosen hour!
        container.findAll(n => n.dataset?.searchBack !== undefined)[0].dispatch('click');
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '2');
        container.findAll(n => n.dataset?.searchDuracion === '4')[0].dispatch('click');
        await flush();
        await flush();
        assert.equal(state.hora, '');
        assert.equal(container.findAll(n => n.classList?.contains('on') && n.dataset?.searchHora !== undefined).length, 0);

        // Pick 15:00 again -> Step 3 -> pick specific court option -> back to Step 2 -> Cambiar de día -> Step 1 -> change locality clears hora.
        container.findAll(n => n.dataset?.searchHora === '15:00')[0].dispatch('click');
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '3');
        container.findAll(n => n.dataset?.searchOption === 'hollywood:1')[0].dispatch('click');
        assert.equal(selections.length, 3);
        assert.equal(selections[2].club, 'hollywood');
        assert.equal(selections[2].cancha, 1);

        // Go back to Step 2, trigger empty state via Noche, click Cambiar de día -> Step 1, change locality -> clears hora!
        container.findAll(n => n.dataset?.searchBack !== undefined)[0].dispatch('click');
        await flush();
        container.findAll(n => n.dataset?.searchFranja === 'noche')[0].dispatch('click');
        await flush();
        await flush();
        container.findAll(n => n.dataset?.searchChangeDay !== undefined)[0].dispatch('click');
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined)[0].dataset.searchModal, '1');

        state.hora = '15:00';
        const locSelect = container.findAll(n => n.dataset?.searchLocalidad !== undefined)[0];
        locSelect.value = 'pba\u0000vicente_lopez';
        locSelect.dispatch('change');
        assert.equal(state.hora, '');
        assert.equal(state.localidad.localidad, 'vicente_lopez');

        // Escape closes search modal cleanly.
        doc.dispatch('keydown', {key: 'Escape'});
        assert.equal(container.findAll(n => n.dataset?.searchModal !== undefined).length, 0);

        controller.destroy();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
});

test('createPlayersApp wires default #26 onOpenPartida and onLeavePartida hooks to abrir_partida and salir', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const previousDocument = globalThis.document;
    const previousWindow = globalThis.window;
    const {makeNode, doc} = createRichFakeDom();
    globalThis.document = doc;
    let currentSearch = '?tab=mis-reservas';
    globalThis.window = {
        location: {
            get search() { return currentSearch; },
            href: 'http://127.0.0.1/jugadores?tab=mis-reservas',
        },
        history: {
            replaceState(_s, _t, url) { currentSearch = String(url).replace(/^[^?]*/, ''); },
            pushState(_s, _t, url) { currentSearch = String(url).replace(/^[^?]*/, ''); },
        },
        addEventListener() {},
        removeEventListener() {},
    };
    try {
        const root = makeNode('div');
        const calls = [];
        let opened = false;
        let left = false;
        const mockApi = {
            getSession: () => ({token: 't', expiresIn: 3600, user: {id: 'u1', usuario: 'ana'}}),
            getUser: () => ({id: 'u1', usuario: 'ana'}),
            isAuthenticated: () => true,
            clearSession: () => {},
            register: async () => { throw new Error('unused'); },
            login: async () => { throw new Error('unused'); },
            logout: async () => {},
            getReservationWindow: async () => ({desde: '2026-11-30', hasta: '2026-12-14'}),
            async callProcedure(name, params) {
                calls.push([name, params]);
                if (name === 'mis_reservas') {
                    return {
                        propias: [{
                            club: 'palermo',
                            cancha: 1,
                            fecha: '2026-12-01',
                            hora_inicio: '19:00',
                            bloques: 2,
                            nombre_club: 'Pádel Palermo',
                            nombre_cancha: 'Cancha 1',
                            partida: opened ? {jugadores: ['ana']} : null,
                        }],
                        unidas: left ? [] : [{
                            club: 'hollywood',
                            cancha: 1,
                            fecha: '2026-12-02',
                            hora_inicio: '20:00',
                            bloques: 2,
                            nombre_club: 'Hollywood Pádel',
                            nombre_cancha: 'Cancha Central',
                            creador: 'bruno',
                            jugadores: ['bruno', 'ana'],
                        }],
                    };
                }
                if (name === 'abrir_partida') { opened = true; return {}; }
                if (name === 'salir') { left = true; return {}; }
                throw new Error(`Unexpected procedure ${name}`);
            },
        };

        const app = createPlayersApp(root, {api: mockApi});
        await flush();
        await flush();

        // Default wiring exposes Abrir Partida and Salir in Mis reservas
        root.findAll(n => n.dataset?.abrirPartida !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.ok(calls.some(([n, p]) => n === 'abrir_partida' && p.club === 'palermo' && p.cancha === 1));

        root.findAll(n => n.dataset?.salirPartida !== undefined)[0].dispatch('click');
        await flush();
        await flush();
        assert.ok(calls.some(([n, p]) => n === 'salir' && p.club === 'hollywood' && p.cancha === 1));

        app.destroy();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    }
});
