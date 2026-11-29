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
} from '../front-jugadores/dist/nav.js';
import {
    ApiRequestError,
    createApiClient,
} from '../front-jugadores/dist/api.js';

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
