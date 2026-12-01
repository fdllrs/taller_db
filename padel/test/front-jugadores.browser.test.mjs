import assert from 'node:assert/strict';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createValidatedPool, loadTabData} from 'ssot2026';
import {startPadelServer} from '../dist/server.js';
import {padelSystem} from '../dist/system.js';
import {withBrowser, until} from './helpers/browser.mjs';
import {withPadelDatabase} from './helpers/database.mjs';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

const TEST_SECRET = 'padel-browser-test-jwt-secret-with-more-than-32-bytes';
const skipBrowser = process.env['BROWSER_BIN'] ? false : 'Set BROWSER_BIN to run browser verification';

test('Front de Jugadores: auth, verbatim errors, memory-only session, URL tabs, nav widget, responsive 768px & neon theme', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({config}) => {
        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            adminCredentials: {username: 'admin_browser', password: 'padel_admin_password_2026'},
        });
        try {
            const origin = `http://127.0.0.1:${started.port}`;
            await withBrowser(async ({send, evaluate, errors, pages}) => {
                async function pointerClick(selector, {button = 'left', modifiers = 0} = {}) {
                    const box = await evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: box.x, y: box.y, modifiers});
                    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button, modifiers, clickCount: 1});
                    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button, modifiers, clickCount: 1});
                }

                // Start in mobile viewport (< 768px).
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `${origin}/jugadores`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login form');

                // URL normalized to default tab while on auth screen.
                assert.equal(await evaluate('return window.location.search'), '?tab=partidas');

                // Check neon palette & Bricolage Grotesque typography on auth screen.
                const authStyle = await evaluate(`
                    const body = getComputedStyle(document.body);
                    const card = getComputedStyle(document.querySelector('.auth-card'));
                    const brand = getComputedStyle(document.querySelector('.auth-brand'));
                    const submit = getComputedStyle(document.querySelector('[data-auth-submit]'));
                    const fontLink = document.querySelector('link[href*="Bricolage+Grotesque"]');
                    return {
                        bg: body.backgroundColor,
                        fontFamily: body.fontFamily,
                        cardBg: card.backgroundColor,
                        cardBorder: card.borderTopColor,
                        brandColor: brand.color,
                        submitBg: submit.backgroundColor,
                        hasFontLink: Boolean(fontLink),
                    };
                `);
                assert.equal(authStyle.bg, 'rgb(11, 12, 11)');
                assert.equal(authStyle.cardBg, 'rgb(21, 24, 22)');
                assert.equal(authStyle.cardBorder, 'rgb(34, 39, 34)');
                assert.equal(authStyle.brandColor, 'rgb(57, 255, 20)');
                assert.equal(authStyle.submitBg, 'rgb(57, 255, 20)');
                assert.match(authStyle.fontFamily, /Bricolage Grotesque/);
                assert.equal(authStyle.hasFontLink, true);

                // Auth mode switch uses single navigation widget (<a data-nav-widget>).
                assert.equal(await evaluate(`
                    const links = [...document.querySelectorAll('.auth-mode > *')];
                    return links.length === 2 && links.every(el => el.tagName === 'A' && el.hasAttribute('data-nav-widget'));
                `), true);

                // Switch to Register via nav widget.
                await pointerClick('[data-auth-mode="register"]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register form');
                assert.equal(await evaluate('return window.location.search'), '?tab=partidas&modo=registro');

                // Invalid username triggers backend error verbatim.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'ab';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !document.querySelector('[data-auth-error]').hidden"), 'validation error');
                const validationErr = await evaluate(`
                    const el = document.querySelector('[data-auth-error]');
                    return {text: el.textContent, color: getComputedStyle(el).color};
                `);
                assert.equal(
                    validationErr.text,
                    'El usuario debe tener entre 3 y 64 letras, números, puntos, guiones o guiones bajos.',
                );
                assert.equal(validationErr.color, 'rgb(255, 59, 92)');

                // Public registration succeeds and lands on default tab Partidas.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_uno';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'partidas'"), 'partidas tab');
                assert.equal(await evaluate('return window.location.search'), '?tab=partidas');
                assert.equal(await evaluate("return document.querySelector('[data-session-user]').textContent"), 'jugador_uno');
                assert.deepEqual(
                    await evaluate('return {local: localStorage.length, session: sessionStorage.length}'),
                    {local: 0, session: 0},
                );

                // All 3 tabs use the single navigation widget (<a data-nav-widget>).
                const tabsMeta = await evaluate(`
                    const items = [...document.querySelectorAll('.tabs > *')];
                    return items.map(el => ({
                        tag: el.tagName,
                        widget: el.hasAttribute('data-nav-widget'),
                        tab: el.dataset.tab,
                        label: el.textContent,
                        href: el.getAttribute('href'),
                        current: el.getAttribute('aria-current'),
                    }));
                `);
                assert.deepEqual(tabsMeta, [
                    {tag: 'A', widget: true, tab: 'partidas', label: 'Partidas', href: '?tab=partidas', current: 'page'},
                    {tag: 'A', widget: true, tab: 'clubes', label: 'Clubes', href: '?tab=clubes', current: null},
                    {tag: 'A', widget: true, tab: 'mis-reservas', label: 'Mis reservas', href: '?tab=mis-reservas', current: null},
                ]);

                // Neon palette on authenticated shell (tabs panel & active neon accent).
                const shellColors = await evaluate(`
                    const tabs = getComputedStyle(document.querySelector('.tabs'));
                    const activeTab = getComputedStyle(document.querySelector('.tabs [aria-current="page"]'));
                    const heading = getComputedStyle(document.querySelector('.page h1'));
                    return {
                        tabsBg: tabs.backgroundColor,
                        activeColor: activeTab.color,
                        activeTopBorder: activeTab.borderTopColor,
                        headingColor: heading.color,
                    };
                `);
                assert.equal(shellColors.tabsBg, 'rgb(21, 24, 22)');
                assert.equal(shellColors.activeColor, 'rgb(57, 255, 20)');
                assert.equal(shellColors.activeTopBorder, 'rgb(57, 255, 20)');
                assert.equal(shellColors.headingColor, 'rgb(57, 255, 20)');

                // Responsive layout check: < 768px (390px and 767px) -> tabs at BOTTOM.
                for (const width of [390, 767]) {
                    await send('Emulation.setDeviceMetricsOverride', {width, height: 844, deviceScaleFactor: 1, mobile: true});
                    await until(() => evaluate('return window.innerWidth === ' + width), `width ${width}`);
                    const geom = await evaluate(`
                        const tabs = document.querySelector('.tabs').getBoundingClientRect();
                        const main = document.querySelector('main.scroll').getBoundingClientRect();
                        return {
                            tabsTop: tabs.top,
                            tabsBottom: tabs.bottom,
                            mainBottom: main.bottom,
                            viewportHeight: window.innerHeight,
                            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                        };
                    `);
                    assert.ok(geom.tabsTop >= geom.mainBottom - 1, `Expected bottom tabs at ${width}px: ${JSON.stringify(geom)}`);
                    assert.ok(Math.abs(geom.tabsBottom - geom.viewportHeight) <= 2, `Expected tabs flush to bottom at ${width}px: ${JSON.stringify(geom)}`);
                    assert.equal(geom.overflow, false, `Unexpected overflow at ${width}px`);
                }

                // Responsive layout check: >= 768px (768px and 1280px) -> tabs in TOP bar.
                for (const width of [768, 1280]) {
                    await send('Emulation.setDeviceMetricsOverride', {width, height: 800, deviceScaleFactor: 1, mobile: false});
                    await until(() => evaluate('return window.innerWidth === ' + width), `width ${width}`);
                    const geom = await evaluate(`
                        const tabs = document.querySelector('.tabs').getBoundingClientRect();
                        const main = document.querySelector('main.scroll').getBoundingClientRect();
                        const activeTab = getComputedStyle(document.querySelector('.tabs [aria-current="page"]'));
                        return {
                            tabsTop: tabs.top,
                            tabsBottom: tabs.bottom,
                            mainTop: main.top,
                            activeBottomBorder: activeTab.borderBottomColor,
                            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                        };
                    `);
                    assert.ok(Math.abs(geom.tabsTop) <= 2, `Expected top tabs at ${width}px: ${JSON.stringify(geom)}`);
                    assert.ok(geom.tabsBottom <= geom.mainTop + 1, `Expected tabs above main at ${width}px: ${JSON.stringify(geom)}`);
                    assert.equal(geom.activeBottomBorder, 'rgb(57, 255, 20)');
                    assert.equal(geom.overflow, false, `Unexpected overflow at ${width}px`);
                }

                // Plain-click tab switching updates URL & active panel, and history Back/Forward sync via popstate.
                await pointerClick('.tabs [data-tab="clubes"]');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'clubes'"), 'clubes tab');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');

                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'mis-reservas'"), 'mis-reservas tab');
                assert.equal(await evaluate('return window.location.search'), '?tab=mis-reservas');

                await evaluate('window.history.back()');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'clubes'"), 'popstate back to clubes');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');

                // Ctrl+click on a nav widget opens target URL in a new browser tab without changing current tab.
                const pagesBefore = (await pages()).length;
                await pointerClick('.tabs [data-tab="mis-reservas"]', {modifiers: 2}); // 2 = Ctrl
                await until(async () => (await pages()).length === pagesBefore + 1, 'ctrl+click new tab');
                const openedPages = await pages();
                assert.ok(
                    openedPages.some(page => page.url.includes('/jugadores?tab=mis-reservas')),
                    `Expected new tab at /jugadores?tab=mis-reservas, got: ${JSON.stringify(openedPages.map(p => p.url))}`,
                );
                // Current tab remained on clubes.
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');

                // Reloading clears in-memory session -> returns to login screen while preserving ?tab=clubes!
                await send('Page.reload');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login after reload');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');
                assert.deepEqual(
                    await evaluate('return {local: localStorage.length, session: sessionStorage.length}'),
                    {local: 0, session: 0},
                );

                // Wrong password displays exact backend error text.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_uno';
                    document.querySelector('input[name="contrasena"]').value = 'contrasena_incorrecta_99';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !document.querySelector('[data-auth-error]').hidden"), 'wrong password error');
                assert.equal(
                    await evaluate("return document.querySelector('[data-auth-error]').textContent"),
                    'No existe usuario con esas credenciales.',
                );

                // Duplicate username on Register displays exact backend error text while preserving ?tab=clubes.
                await pointerClick('[data-auth-mode="register"]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register mode');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes&modo=registro');
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_uno';
                    document.querySelector('input[name="contrasena"]').value = 'otra_clave_valida_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !document.querySelector('[data-auth-error]').hidden"), 'duplicate user error');
                assert.equal(
                    await evaluate("return document.querySelector('[data-auth-error]').textContent"),
                    'Ese nombre de usuario ya está en uso.',
                );

                // Log back in -> restores preserved Clubes tab from URL!
                await pointerClick('[data-auth-mode="login"]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login mode');
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_uno';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'clubes'"), 'restored clubes tab');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');

                // Logout returns to auth screen.
                await pointerClick('[data-logout]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login after logout');
                assert.equal(await evaluate('return window.location.search'), '?tab=clubes');

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});

test('Front de Jugadores Clubes tab: localities, horario formatting, club day/court blocks, URL state & nav widget', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );

        // Compute relative dates from PostgreSQL Argentina clock.
        const {rows: [clock]} = await validatedPool.query(
            `SELECT localtimestamp::date AS hoy,
                    (
                        SELECT (localtimestamp::date + offset_dias)
                        FROM generate_series(0, 14) AS offset_dias
                        WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 7
                        LIMIT 1
                    ) AS proximo_domingo,
                    (
                        SELECT (localtimestamp::date + offset_dias)
                        FROM generate_series(1, 14) AS offset_dias
                        WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                        LIMIT 1
                    ) AS proximo_habil`,
        );

        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const origin = `http://127.0.0.1:${started.port}`;
            await withBrowser(async ({send, evaluate, errors, pages}) => {
                async function pointerClick(selector, {modifiers = 0} = {}) {
                    const box = await evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: box.x, y: box.y, modifiers});
                    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', modifiers, clickCount: 1});
                    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', modifiers, clickCount: 1});
                }

                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `${origin}/jugadores?tab=clubes&modo=registro`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register form');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_clubes_ui';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return document.querySelectorAll('[data-club-card]').length === 2"), 'palermo clubs');

                // Seed a reservation on proximo_habil on Cancha 1 at 19:00-20:00.
                await validatedPool.query(
                    `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                     VALUES ('palermo', 1, $1, '19:00', 'jugador_clubes_ui', NULL)`,
                    [clock.proximo_habil],
                );
                await validatedPool.query(
                    `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                     VALUES ('palermo', 1, $1, '19:00', '19:00'), ('palermo', 1, $1, '19:30', '19:00')`,
                    [clock.proximo_habil],
                );

                // Locality select only shows localidades with clubs (Palermo & Vicente López, not Belgrano).
                const locOptions = await evaluate(`
                    return [...document.querySelectorAll('[data-localidad-select] option')].map(o => o.textContent);
                `);
                assert.deepEqual(locOptions, [
                    'Palermo, Ciudad Autónoma de Buenos Aires',
                    'Vicente López, Provincia de Buenos Aires',
                ]);

                // Club cards are <a data-nav-widget> with formatted Horario text.
                const palermoCards = await evaluate(`
                    return [...document.querySelectorAll('[data-club-card]')].map(el => ({
                        tag: el.tagName,
                        nav: el.hasAttribute('data-nav-widget'),
                        club: el.dataset.clubCard,
                        text: el.textContent,
                    }));
                `);
                assert.equal(palermoCards[0].tag, 'A');
                assert.equal(palermoCards[0].nav, true);
                assert.match(palermoCards[0].text, /Hollywood Pádel/);
                assert.match(palermoCards[0].text, /Lun a Vie 9 a 23 · Sáb a Dom 9 a 22/);
                assert.match(palermoCards[1].text, /Pádel Palermo/);
                assert.match(palermoCards[1].text, /Lun a Sáb 8 a 24 · Dom cerrado/);

                // Switch locality to Vicente López -> updates URL and lists Olivos Pádel Club.
                await evaluate(`
                    const sel = document.querySelector('[data-localidad-select]');
                    sel.selectedIndex = 1;
                    sel.dispatchEvent(new Event('change', {bubbles: true}));
                `);
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"olivos\"]')"), 'olivos card');
                assert.equal(
                    await evaluate('return window.location.search'),
                    '?tab=clubes&provincia=pba&localidad=vicente_lopez',
                );
                assert.match(
                    await evaluate("return document.querySelector('[data-club-card=\"olivos\"]').textContent"),
                    /Lun a Vie 8:30 a 23:30 · Sáb a Dom 9 a 21/,
                );

                // Switch back to Palermo and Ctrl+click Palermo card -> opens new tab.
                await evaluate(`
                    const sel = document.querySelector('[data-localidad-select]');
                    sel.selectedIndex = 0;
                    sel.dispatchEvent(new Event('change', {bubbles: true}));
                `);
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"palermo\"]')"), 'palermo card back');
                const pagesBefore = (await pages()).length;
                await pointerClick('[data-club-card="palermo"]', {modifiers: 2});
                await until(async () => (await pages()).length === pagesBefore + 1, 'ctrl+click club card new tab');

                // Plain-click Pádel Palermo -> opens club detail view.
                await pointerClick('[data-club-card="palermo"]');
                await until(() => evaluate("return !!document.querySelector('[data-club-days]')"), 'club detail days');
                assert.equal(
                    await evaluate('return window.location.search'),
                    '?tab=clubes&provincia=caba&localidad=palermo&club=palermo',
                );

                // 15 date tiles rendered as <a data-nav-widget>; day 0 displays date parts + HOY badge (never bare "Hoy").
                const dayMeta = await evaluate(`
                    const tiles = [...document.querySelectorAll('[data-club-date]')];
                    return {
                        count: tiles.length,
                        firstTag: tiles[0].tagName,
                        firstNav: tiles[0].hasAttribute('data-nav-widget'),
                        firstDate: tiles[0].dataset.clubDate,
                        firstText: tiles[0].textContent,
                        hasDateTitle: document.querySelector('[data-club-fecha]').textContent.length > 5,
                    };
                `);
                assert.equal(dayMeta.count, 15);
                assert.equal(dayMeta.firstTag, 'A');
                assert.equal(dayMeta.firstNav, true);
                assert.equal(dayMeta.firstDate, clock.hoy);
                assert.match(dayMeta.firstText, /\d+/);
                assert.match(dayMeta.firstText, /HOY/);
                assert.equal(dayMeta.hasDateTitle, true);

                // Click Sunday tile -> closed message.
                await pointerClick(`[data-club-date="${clock.proximo_domingo}"]`);
                await until(() => evaluate("return !!document.querySelector('[data-club-closed]')"), 'closed sunday');

                // Click weekday tile -> shows occupied 19:00/19:30 on Cancha 1 and free 20:00.
                await pointerClick(`[data-club-date="${clock.proximo_habil}"]`);
                await until(() => evaluate("return !!document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"19:00\"]')"), 'weekday blocks');

                const slotStates = await evaluate(`
                    const c1 = document.querySelector('[data-cancha-card="1"]');
                    const c2 = document.querySelector('[data-cancha-card="2"]');
                    return {
                        c1_1900: c1.querySelector('[data-slot-hora="19:00"]').disabled,
                        c1_1930: c1.querySelector('[data-slot-hora="19:30"]').disabled,
                        c1_1830: c1.querySelector('[data-slot-hora="18:30"]').disabled,
                        c1_2000: c1.querySelector('[data-slot-hora="20:00"]').disabled,
                        c1_2330: c1.querySelector('[data-slot-hora="23:30"]').disabled,
                        c2_1900: c2.querySelector('[data-slot-hora="19:00"]').disabled,
                    };
                `);
                assert.deepEqual(slotStates, {
                    c1_1900: true, // reserved
                    c1_1930: true, // reserved
                    c1_1830: true, // only 30m before reserved 19:00 -> cannot fit 1 h
                    c1_2000: false, // free
                    c1_2330: true, // only 30m before 24:00 -> cannot fit 1 h
                    c2_1900: false, // Cancha 2 free at 19:00
                });

                // Switch duration to 1 h 30 (3 blocks) -> 18:00 can no longer fit 1h30 before 19:00 reservation.
                await pointerClick('[data-duracion="3"]');
                await until(() => evaluate("return document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"18:00\"]').disabled === true"), '1h30 disables 18:00');
                assert.equal(
                    await evaluate("return document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"20:00\"]').disabled"),
                    false,
                );

                // Click free slot -> opens confirmation sheet with Club, switchable free Canchas, date, range & duration; Volver closes cleanly.
                await pointerClick('[data-cancha-card="1"] [data-slot-hora="20:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'booking sheet open');
                const sheetSummary = await evaluate(`
                    const sheet = document.querySelector('[data-booking-sheet]');
                    return {
                        text: sheet.textContent,
                        canchaChips: [...sheet.querySelectorAll('[data-sheet-cancha]')].map(b => b.textContent),
                    };
                `);
                assert.match(sheetSummary.text, /Pádel Palermo/);
                assert.match(sheetSummary.text, /20:00 – 21:30/);
                assert.match(sheetSummary.text, /1 h 30/);
                assert.deepEqual(sheetSummary.canchaChips, ['Cancha 1', 'Cancha 2']);
                await pointerClick('[data-sheet-close]');
                await until(() => evaluate("return !document.querySelector('[data-booking-sheet]')"), 'booking sheet closed');

                // Desktop width check -> no horizontal overflow.
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await until(() => evaluate('return window.innerWidth === 1280'), 'desktop 1280');
                assert.equal(
                    await evaluate('return document.documentElement.scrollWidth > document.documentElement.clientWidth'),
                    false,
                );

                // Back link returns to Clubes list.
                await pointerClick('[data-club-back]');
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"palermo\"]')"), 'back to clubs list');
                assert.equal(
                    await evaluate('return window.location.search'),
                    '?tab=clubes&provincia=caba&localidad=palermo',
                );

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});

test('Front de Jugadores Reservar y cancelar: booking sheet, Reserva confirmada, Mis reservas propias/unidas, and cancel confirmation', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );

        const {rows: [clock]} = await validatedPool.query(
            `SELECT (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(1, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                LIMIT 1
            ) AS proximo_habil,
            (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(2, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                LIMIT 1
            ) AS segundo_habil`,
        );

        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const origin = `http://127.0.0.1:${started.port}`;

            // Register a second player via API for SQL-seeded Partida unida.
            const reg2 = await fetch(`${origin}/api/auth/register`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({usuario: 'jugador_creador_ui', contrasena: 'padel_jugador_2026'}),
            });
            assert.equal(reg2.status, 201);

            await withBrowser(async ({send, evaluate, errors}) => {
                async function pointerClick(selector) {
                    const box = await evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: box.x, y: box.y});
                    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1});
                    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1});
                }

                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `${origin}/jugadores?tab=clubes&provincia=caba&localidad=palermo&club=palermo&fecha=${clock.proximo_habil}&modo=registro`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register form');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_e2e_res';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"20:00\"]')"), 'club blocks loaded');

                // Seed a joined Partida (unida) on segundo_habil so Mis reservas shows both propias & unidas.
                await validatedPool.query(
                    `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                     VALUES ('hollywood', 1, $1, '19:00', 'jugador_creador_ui', NULL)`,
                    [clock.segundo_habil],
                );
                await validatedPool.query(
                    `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                     VALUES ('hollywood', 1, $1, '19:00', '19:00'), ('hollywood', 1, $1, '19:30', '19:00')`,
                    [clock.segundo_habil],
                );
                await validatedPool.query(
                    `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
                     VALUES ('hollywood', 1, $1, '19:00')`,
                    [clock.segundo_habil],
                );
                await validatedPool.query(
                    `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
                     VALUES ('hollywood', 1, $1, '19:00', 'jugador_creador_ui', 1),
                            ('hollywood', 1, $1, '19:00', 'jugador_e2e_res', 2)`,
                    [clock.segundo_habil],
                );

                // Select 1 h 30 and tap free block 20:00 on Cancha 1 -> bottom sheet opens.
                await pointerClick('[data-duracion="3"]');
                await pointerClick('[data-cancha-card="1"] [data-slot-hora="20:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'confirm sheet');
                await until(() => evaluate("const el = document.querySelector('[data-booking-sheet]'); return !!el && Math.abs(el.getBoundingClientRect().bottom - window.innerHeight) <= 2"), 'bottom sheet settled');

                // Mobile bottom sheet geometry check.
                const mobileSheetGeom = await evaluate(`
                    const r = document.querySelector('[data-booking-sheet]').getBoundingClientRect();
                    return {left: r.left, right: r.right, bottom: r.bottom, viewportW: window.innerWidth, viewportH: window.innerHeight};
                `);
                assert.equal(mobileSheetGeom.left, 0);
                assert.equal(mobileSheetGeom.right, 390);
                assert.ok(Math.abs(mobileSheetGeom.bottom - mobileSheetGeom.viewportH) <= 2);

                // Switch court to Cancha 2 inside sheet and confirm reservation.
                await pointerClick('[data-sheet-cancha="2"]');
                await pointerClick('[data-sheet-confirm]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'hecha'"), 'confirmed sheet');
                const confirmedText = await evaluate("return document.querySelector('[data-booking-sheet]').textContent");
                assert.match(confirmedText, /Reserva confirmada/);
                assert.match(confirmedText, /Cancha 2/);

                // Listo closes sheet and navigates to Partidas.
                await pointerClick('[data-sheet-done]');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'partidas'"), 'landed on partidas');
                assert.equal(await evaluate('return window.location.search'), '?tab=partidas');

                // Navigate to Mis reservas -> verify propias and unidas.
                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return !!document.querySelector('[data-reserva-propia]') && !!document.querySelector('[data-partida-unida]')"), 'mis reservas loaded');

                const misText = await evaluate("return document.querySelector('[data-tab-panel=\"mis-reservas\"]').textContent");
                assert.match(misText, /Pádel Palermo/);
                assert.match(misText, /Cancha 2 · 20:00 – 21:30/);
                assert.match(misText, /Hollywood Pádel/);
                assert.match(misText, /Creada por jugador_creador_ui/);
                assert.match(misText, /2\/4/);

                // Check desktop >=768px modal sheet geometry by briefly opening a slot on Clubes.
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await pointerClick('.tabs [data-tab="clubes"]');
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"palermo\"]')"), 'clubes list');
                await pointerClick('[data-club-card="palermo"]');
                await until(() => evaluate(`return !!document.querySelector('[data-club-date="${clock.proximo_habil}"]')`), 'palermo detail');
                await pointerClick(`[data-club-date="${clock.proximo_habil}"]`);
                await until(() => evaluate("return document.querySelector('[data-cancha-card=\"2\"] [data-slot-hora=\"20:00\"]')?.disabled === true"), 'cancha 2 20:00 now busy');
                await pointerClick('[data-cancha-card="1"] [data-slot-hora="20:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'desktop sheet');
                const desktopSheetGeom = await evaluate(`
                    const r = document.querySelector('[data-booking-sheet]').getBoundingClientRect();
                    return {width: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, viewportW: window.innerWidth};
                `);
                assert.ok(Math.abs(desktopSheetGeom.width - 440) <= 2);
                assert.ok(desktopSheetGeom.left > 100 && desktopSheetGeom.right < 1180);
                await pointerClick('[data-sheet-close]');
                await until(() => evaluate("return !document.querySelector('[data-booking-sheet]')"), 'desktop sheet closed');

                // Back to Mis reservas -> 2-step Cancelar Reserva with #ff3b5c red styling.
                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return !!document.querySelector('[data-cancelar-pedir]')"), 'cancel button visible');
                const cancelColor = await evaluate("return getComputedStyle(document.querySelector('[data-cancelar-pedir]')).color");
                assert.equal(cancelColor, 'rgb(255, 59, 92)');

                await pointerClick('[data-cancelar-pedir]');
                await until(() => evaluate("return !!document.querySelector('[data-cancelar-confirmar]')"), 'confirm cancel prompt');
                const confirmBg = await evaluate("return getComputedStyle(document.querySelector('[data-cancelar-confirmar]')).backgroundColor");
                assert.equal(confirmBg, 'rgb(255, 59, 92)');

                // Dismiss with "No", then confirm on second try.
                await pointerClick('[data-cancelar-no]');
                await until(() => evaluate("return !document.querySelector('[data-cancelar-confirmar]')"), 'confirm dismissed');

                await pointerClick('[data-cancelar-pedir]');
                await until(() => evaluate("return !!document.querySelector('[data-cancelar-confirmar]')"), 'confirm reopened');
                await pointerClick('[data-cancelar-confirmar]');
                await until(() => evaluate("return !!document.querySelector('[data-empty-propias]')"), 'propias now empty');

                // Verify slot 20:00 on Cancha 2 is free again in Clubes.
                await pointerClick('.tabs [data-tab="clubes"]');
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"palermo\"]')"), 'clubes list after cancel');
                await pointerClick('[data-club-card="palermo"]');
                await until(() => evaluate(`return !!document.querySelector('[data-club-date="${clock.proximo_habil}"]')`), 'palermo detail after cancel');
                await pointerClick(`[data-club-date="${clock.proximo_habil}"]`);
                await until(() => evaluate("return document.querySelector('[data-cancha-card=\"2\"] [data-slot-hora=\"20:00\"]')?.disabled === false"), 'cancha 2 20:00 free again');

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});

test('Front de Jugadores Partidas: Abrir Partida from Reserva confirmada & Mis reservas, Partidas tab filters, Unirme, Salir, and creator state', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );

        const {rows: [clock]} = await validatedPool.query(
            `SELECT (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(1, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                LIMIT 1
            ) AS proximo_habil,
            (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(2, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 6
                LIMIT 1
            ) AS segundo_habil`,
        );

        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const origin = `http://127.0.0.1:${started.port}`;
            await withBrowser(async ({send, evaluate, errors}) => {
                async function pointerClick(selector) {
                    const box = await evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: box.x, y: box.y});
                    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1});
                    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1});
                }

                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await send('Page.navigate', {url: `${origin}/jugadores?tab=clubes&provincia=caba&localidad=palermo&club=palermo&fecha=${clock.proximo_habil}&modo=registro`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register creator');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'creador_e2e';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"19:00\"]')"), 'club loaded');

                // 1. Reserve Cancha 1 at 19:00 and open Partida directly from "Reserva confirmada"
                await pointerClick('[data-cancha-card="1"] [data-slot-hora="19:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'confirm sheet');
                await pointerClick('[data-sheet-confirm]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'hecha'"), 'confirmed sheet');
                await pointerClick('[data-sheet-open-partida]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'partida'"), 'partida opened sheet');
                await pointerClick('[data-sheet-done]');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'partidas'"), 'partidas tab');
                await until(() => evaluate("return !!document.querySelector('[data-partida-card]')"), 'creator partida card');

                const creatorCard = await evaluate(`
                    const card = document.querySelector('[data-partida-card]');
                    return {
                        text: card.textContent,
                        estado: card.querySelector('[data-partida-estado]')?.dataset.partidaEstado,
                        initials: card.querySelector('.lug.on')?.textContent,
                        tile: card.querySelector('.cal.st')?.textContent,
                    };
                `);
                assert.equal(creatorCard.estado, 'creador');
                assert.equal(creatorCard.initials, 'CE');
                assert.match(creatorCard.text, /Pádel Palermo/);
                assert.match(creatorCard.text, /Cancha 1 · 19:00 – 20:00/);
                assert.match(creatorCard.text, /1\/4/);
                assert.match(creatorCard.text, /Creada por creador_e2e/);
                assert.match(creatorCard.text, /Sos el creador/);

                // 2. Reserve a second slot on segundo_habil without opening from sheet, then open from Mis reservas
                await pointerClick('.tabs [data-tab="clubes"]');
                await until(() => evaluate("return !!document.querySelector('[data-club-card=\"hollywood\"]')"), 'clubes list');
                await pointerClick('[data-club-card="hollywood"]');
                await until(() => evaluate(`return !!document.querySelector('[data-club-date="${clock.segundo_habil}"]')`), 'hollywood detail');
                await pointerClick(`[data-club-date="${clock.segundo_habil}"]`);
                await until(() => evaluate("return !!document.querySelector('[data-cancha-card=\"1\"] [data-slot-hora=\"20:00\"]')"), 'hollywood 20:00');
                await pointerClick('[data-cancha-card="1"] [data-slot-hora="20:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'confirm hollywood');
                await pointerClick('[data-sheet-confirm]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'hecha'"), 'hecha hollywood');
                await pointerClick('[data-sheet-done]');

                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return !!document.querySelector('[data-abrir-partida]')"), 'abrir partida button in mis reservas');
                await pointerClick('[data-abrir-partida]');
                await until(() => evaluate("return !document.querySelector('[data-abrir-partida]') && document.querySelectorAll('.lug.on').length === 2"), 'second partida opened in mis reservas');

                // 3. Logout and register a second player to test Partidas day filter, Unirme, and Salir
                await pointerClick('[data-logout]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'logged out');
                await pointerClick('[data-auth-mode="register"]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register player 2');
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_invitado';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'mis-reservas'"), 'guest authenticated on preserved tab');
                await pointerClick('.tabs [data-tab="partidas"]');
                await until(() => evaluate("return document.querySelector('[data-tab-panel]')?.dataset.tabPanel === 'partidas'"), 'guest on partidas');
                await until(() => evaluate("return document.querySelectorAll('[data-partida-card]').length === 2"), 'both open partidas visible');

                // Switch locality to Vicente López (empty) and back to Palermo
                await evaluate(`
                    const sel = document.querySelector('[data-partidas-localidad]');
                    sel.value = 'pba\\u0000vicente_lopez';
                    sel.dispatchEvent(new Event('change'));
                `);
                await until(() => evaluate("return !!document.querySelector('[data-empty-partidas]')"), 'empty partidas in vicente lopez');
                await evaluate(`
                    const sel = document.querySelector('[data-partidas-localidad]');
                    sel.value = 'caba\\u0000palermo';
                    sel.dispatchEvent(new Event('change'));
                `);
                await until(() => evaluate("return document.querySelectorAll('[data-partida-card]').length === 2"), 'back to palermo partidas');

                // Filter by proximo_habil -> narrows to 1 card and updates URL
                await pointerClick(`[data-partidas-date="${clock.proximo_habil}"]`);
                await until(() => evaluate("return document.querySelectorAll('[data-partida-card]').length === 1"), 'filtered to 1 card');
                assert.equal(
                    await evaluate('return window.location.search'),
                    `?tab=partidas&provincia=caba&localidad=palermo&fecha=${clock.proximo_habil}`,
                );

                // Unirme -> shows Estás anotado, 2/4, and Salir
                await pointerClick('[data-partida-unirse]');
                await until(() => evaluate("return document.querySelector('[data-partida-estado]')?.dataset.partidaEstado === 'anotado'"), 'joined on partidas tab');
                const afterJoinText = await evaluate("return document.querySelector('[data-partida-card]').textContent");
                assert.match(afterJoinText, /2\/4/);
                assert.match(afterJoinText, /Estás anotado/);

                // Leave from Partidas tab -> returns to Unirme (1/4)
                await pointerClick('[data-partida-salir]');
                await until(() => evaluate("return !!document.querySelector('[data-partida-unirse]')"), 'left on partidas tab');

                // Join again, then leave from Mis reservas (unidas)
                await pointerClick('[data-partida-unirse]');
                await until(() => evaluate("return !!document.querySelector('[data-partida-salir]')"), 'rejoined');
                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return !!document.querySelector('[data-salir-partida]')"), 'salir in mis reservas');
                await pointerClick('[data-salir-partida]');
                await until(() => evaluate("return !!document.querySelector('[data-empty-unidas]')"), 'unidas now empty');

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});

test('Front de Jugadores Búsqueda en 3 pasos: CTA, full-screen/modal responsive, calendar window, single-option skip, clearing hour, and booking sheet', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);
        await validatedPool.query(
            `DELETE FROM ssot.partida_jugadores;
             DELETE FROM ssot.partidas;
             DELETE FROM ssot.bloques_reservados;
             DELETE FROM ssot.reservas;`,
        );

        const {rows: [clock]} = await validatedPool.query(
            `SELECT localtimestamp::date AS hoy,
                    (localtimestamp::date + 14) AS hasta,
                    (
                        SELECT (localtimestamp::date + offset_dias)
                        FROM generate_series(1, 14) AS offset_dias
                        WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int BETWEEN 1 AND 5
                        LIMIT 1
                    ) AS proximo_habil`,
        );

        const started = await startPadelServer({
            port: 0,
            host: '127.0.0.1',
            databaseConfig: config,
            jwtSecret: TEST_SECRET,
            initializeUsers: false,
        });
        try {
            const origin = `http://127.0.0.1:${started.port}`;

            // Register creator and occupy 3 of 4 Palermo courts at 20:00-21:00 on proximo_habil,
            // leaving only ('palermo', 2) free at 20:00 so step 3 is skipped for 20:00!
            await fetch(`${origin}/api/auth/register`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({usuario: 'jugador_ocupador', contrasena: 'padel_jugador_2026'}),
            });
            await validatedPool.query(
                `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
                 VALUES ('palermo', 1, $1, '20:00', 'jugador_ocupador', NULL),
                        ('hollywood', 1, $1, '20:00', 'jugador_ocupador', NULL),
                        ('hollywood', 2, $1, '20:00', 'jugador_ocupador', NULL)`,
                [clock.proximo_habil],
            );
            await validatedPool.query(
                `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
                 VALUES ('palermo', 1, $1, '20:00', '20:00'), ('palermo', 1, $1, '20:30', '20:00'),
                        ('hollywood', 1, $1, '20:00', '20:00'), ('hollywood', 1, $1, '20:30', '20:00'),
                        ('hollywood', 2, $1, '20:00', '20:00'), ('hollywood', 2, $1, '20:30', '20:00')`,
                [clock.proximo_habil],
            );

            await withBrowser(async ({send, evaluate, errors}) => {
                async function pointerClick(selector) {
                    const box = await evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                    await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: box.x, y: box.y});
                    await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1});
                    await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1});
                }

                // Mobile viewport (< 768px): full-screen search modal.
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `${origin}/jugadores?tab=partidas&modo=registro`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"register\"]')"), 'register form');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'jugador_search_e2e';
                    document.querySelector('input[name="contrasena"]').value = 'padel_jugador_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-search-cta]')"), 'search CTA visible');

                const initialCta = await evaluate("return document.querySelector('[data-search-cta]').textContent");
                assert.match(initialCta, /Reservar una Cancha/);
                assert.match(initialCta, /Elegí dónde y cuándo/);

                // Open 3-step search on mobile -> full-screen geometry.
                await pointerClick('[data-search-cta]');
                await until(() => evaluate("return document.querySelector('[data-search-modal]')?.dataset.searchModal === '1'"), 'step 1 open');
                await until(() => evaluate("return document.querySelectorAll('[data-search-day]').length === 15"), 'calendar window loaded');

                const mobileModalGeom = await evaluate(`
                    const r = document.querySelector('[data-search-modal]').getBoundingClientRect();
                    const days = [...document.querySelectorAll('[data-search-day]')].map(d => d.dataset.searchDay);
                    const hoyText = document.querySelector('[data-search-day="' + days[0] + '"]').textContent;
                    const disabledOff = [...document.querySelectorAll('[data-search-day-off]')].every(d => d.disabled);
                    return {
                        left: r.left,
                        top: r.top,
                        width: r.width,
                        height: r.height,
                        firstDay: days[0],
                        lastDay: days[days.length - 1],
                        hoyText,
                        disabledOff,
                        locCount: document.querySelectorAll('[data-search-localidad] option').length,
                    };
                `);
                assert.equal(mobileModalGeom.left, 0);
                assert.equal(mobileModalGeom.top, 0);
                assert.equal(mobileModalGeom.width, 390);
                assert.equal(mobileModalGeom.height, 844);
                assert.equal(mobileModalGeom.firstDay, clock.hoy);
                assert.equal(mobileModalGeom.lastDay, clock.hasta);
                assert.match(mobileModalGeom.hoyText, /HOY/);
                assert.equal(mobileModalGeom.disabledOff, true);
                assert.equal(mobileModalGeom.locCount, 2);

                // Pick proximo_habil -> Step 2 (¿A qué hora?).
                await pointerClick(`[data-search-day="${clock.proximo_habil}"]`);
                await until(() => evaluate("return document.querySelector('[data-search-modal]')?.dataset.searchModal === '2'"), 'step 2');
                await until(() => evaluate("return !!document.querySelector('[data-search-hora=\"20:00\"]')"), '20:00 loaded');

                // Filter to Noche (18-24) -> 20:00 has 1 Cancha (step 3 skip!).
                await pointerClick('[data-search-franja="noche"]');
                await until(() => evaluate("return document.querySelector('[data-search-hora=\"20:00\"]')?.textContent.includes('1 Cancha')"), '20:00 shows 1 Cancha');

                await pointerClick('[data-search-hora="20:00"]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'single-option skipped step 3');
                const skipText = await evaluate("return document.querySelector('[data-booking-sheet]').textContent");
                assert.match(skipText, /Pádel Palermo/);
                assert.match(skipText, /Cancha 2/);
                assert.match(skipText, /20:00 – 21:00/);

                // Volver keeps search modal open on step 2.
                await pointerClick('[data-sheet-close]');
                await until(() => evaluate("return !document.querySelector('[data-booking-sheet]')"), 'sheet closed');
                assert.equal(await evaluate("return document.querySelector('[data-search-modal]')?.dataset.searchModal"), '2');

                // Switch duration to 1 h 30 (3) -> clears chosen 20:00.
                await pointerClick('[data-search-duracion="3"]');
                await until(() => evaluate("return !!document.querySelector('[data-search-hora=\"21:00\"]')"), '21:00 loaded for 1h30');
                assert.equal(await evaluate("return document.querySelectorAll('[data-search-hora].on').length"), 0);

                // Pick 21:00 (all 4 courts free) -> advances to Step 3 (¿Dónde?).
                await pointerClick('[data-search-hora="21:00"]');
                await until(() => evaluate("return document.querySelector('[data-search-modal]')?.dataset.searchModal === '3'"), 'step 3');
                const step3Info = await evaluate(`
                    const el = document.querySelector('[data-search-modal]');
                    return {
                        igualText: document.querySelector('[data-search-igual]').textContent,
                        optionsCount: document.querySelectorAll('[data-search-option]').length,
                        resumen: document.querySelector('[data-search-resumen]').textContent,
                    };
                `);
                assert.match(step3Info.igualText, /Me da igual/);
                assert.equal(step3Info.optionsCount, 4);
                assert.match(step3Info.resumen, /Noche · 1 h 30 · 21:00/);

                // Desktop (>= 768px) check: .busqueda becomes centered 560px modal without overflow.
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await until(() => evaluate('return window.innerWidth === 1280'), 'desktop 1280');
                const desktopModalGeom = await evaluate(`
                    const r = document.querySelector('[data-search-modal]').getBoundingClientRect();
                    return {
                        width: r.width,
                        left: r.left,
                        right: r.right,
                        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    };
                `);
                assert.ok(Math.abs(desktopModalGeom.width - 560) <= 2);
                assert.ok(desktopModalGeom.left > 100 && desktopModalGeom.right < 1180);
                assert.equal(desktopModalGeom.overflow, false);

                // Click "Me da igual" -> opens confirmation sheet with freeCanchas switcher -> confirm reservation (and verify Abrir Partida option from #26!).
                await pointerClick('[data-search-igual]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'confirmar'"), 'sheet from Me da igual');
                assert.equal(await evaluate("return document.querySelectorAll('[data-sheet-cancha]').length"), 2);
                await pointerClick('[data-sheet-confirm]');
                await until(() => evaluate("return document.querySelector('[data-booking-sheet]')?.dataset.bookingSheet === 'hecha'"), 'reservation confirmed');
                assert.equal(await evaluate("return !!document.querySelector('[data-sheet-open-partida]')"), true);
                await pointerClick('[data-sheet-done]');
                await until(() => evaluate("return !document.querySelector('[data-booking-sheet]') && !document.querySelector('[data-search-modal]')"), 'closed back to partidas');

                // CTA button now displays summary of last search and Partidas list renders underneath.
                const afterCta = await evaluate("return document.querySelector('[data-search-cta-sub]').textContent");
                assert.match(afterCta, /Palermo · .* · Noche · 1 h 30/);
                await until(() => evaluate("return !!document.querySelector('[data-partidas-list]')"), 'partidas list visible underneath CTA');

                // Mis reservas shows the newly created reservation.
                await pointerClick('.tabs [data-tab="mis-reservas"]');
                await until(() => evaluate("return !!document.querySelector('[data-reserva-propia]')"), 'new reserva visible');
                assert.match(
                    await evaluate("return document.querySelector('[data-reserva-propia]').textContent"),
                    /21:00 – 22:30/,
                );

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});
