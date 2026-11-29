import assert from 'node:assert/strict';
import test from 'node:test';
import {startPadelServer} from '../dist/server.js';
import {withBrowser, until} from './helpers/browser.mjs';
import {withPadelDatabase} from './helpers/database.mjs';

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
