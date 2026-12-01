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
const TEST_SECRET = 'padel-clubes-browser-test-jwt-secret-over-32-bytes';
const skipBrowser = process.env['BROWSER_BIN'] ? false : 'Set BROWSER_BIN to run browser verification';

test('Front de Clubes E2E: login, club selector, neon 40px agenda, reservar with a_nombre_de, titular/partida display, cancel, URL state & nav widget', {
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

        // Give enc_palermo a second club (hollywood) so club selector (>1 club) is tested.
        await validatedPool.query(
            `INSERT INTO ssot.encargados_club (club, usuario)
             VALUES ('hollywood', 'enc_palermo')`,
        );

        const {rows: [clock]} = await validatedPool.query(
            `SELECT localtimestamp::date AS hoy,
                    (
                        SELECT (localtimestamp::date + offset_dias)
                        FROM generate_series(1, 14) AS offset_dias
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

        // Seed 2 existing reservations on proximo_habil in palermo:
        // 1) Cancha 1 at 19:00-20:30 (3 blocks) owned by ana (no a_nombre_de) with SQL-seeded Partida (2/4)
        // 2) Cancha 2 at 18:00-19:00 (2 blocks) owned by enc_palermo with a_nombre_de = 'Teléfono Laura'
        await validatedPool.query(
            `INSERT INTO ssot.reservas (club, cancha, fecha, hora_inicio, titular, a_nombre_de)
             VALUES ('palermo', 1, $1, '19:00', 'ana', NULL),
                    ('palermo', 2, $1, '18:00', 'enc_palermo', 'Teléfono Laura')`,
            [clock.proximo_habil],
        );
        await validatedPool.query(
            `INSERT INTO ssot.bloques_reservados (club, cancha, fecha, hora, hora_inicio)
             VALUES ('palermo', 1, $1, '19:00', '19:00'),
                    ('palermo', 1, $1, '19:30', '19:00'),
                    ('palermo', 1, $1, '20:00', '19:00'),
                    ('palermo', 2, $1, '18:00', '18:00'),
                    ('palermo', 2, $1, '18:30', '18:00')`,
            [clock.proximo_habil],
        );
        await validatedPool.query(
            `INSERT INTO ssot.partidas (club, cancha, fecha, hora_inicio)
             VALUES ('palermo', 1, $1, '19:00')`,
            [clock.proximo_habil],
        );
        await validatedPool.query(
            `INSERT INTO ssot.partida_jugadores (club, cancha, fecha, hora_inicio, usuario, orden)
             VALUES ('palermo', 1, $1, '19:00', 'ana', 1),
                    ('palermo', 1, $1, '19:00', 'bruno', 2)`,
            [clock.proximo_habil],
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

                async function elementCenter(selector) {
                    return evaluate(`
                        const el = document.querySelector(${JSON.stringify(selector)});
                        if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
                        el.scrollIntoView({block: 'center', inline: 'center'});
                        const rect = el.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) throw new Error('Hidden element: ' + ${JSON.stringify(selector)});
                        return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
                    `);
                }

                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await send('Page.navigate', {url: `${origin}/clubes?vista=agenda&club=palermo&fecha=${clock.proximo_habil}`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login form');

                // Neon palette & Bricolage Grotesque typography on login screen.
                const authStyle = await evaluate(`
                    const body = getComputedStyle(document.body);
                    const card = getComputedStyle(document.querySelector('.auth-card'));
                    const brand = getComputedStyle(document.querySelector('.auth-brand'));
                    const submit = getComputedStyle(document.querySelector('[data-auth-submit]'));
                    return {
                        bg: body.backgroundColor,
                        fontFamily: body.fontFamily,
                        cardBg: card.backgroundColor,
                        brandColor: brand.color,
                        submitBg: submit.backgroundColor,
                    };
                `);
                assert.equal(authStyle.bg, 'rgb(11, 12, 11)');
                assert.equal(authStyle.cardBg, 'rgb(21, 24, 22)');
                assert.equal(authStyle.brandColor, 'rgb(57, 255, 20)');
                assert.equal(authStyle.submitBg, 'rgb(57, 255, 20)');
                assert.match(authStyle.fontFamily, /Bricolage Grotesque/);

                // 1. Player with 0 clubs logs in -> sees clear empty state, then logs out.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'ana';
                    document.querySelector('input[name="contrasena"]').value = 'jugador_ana_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-no-clubs]')"), 'no clubs message');
                assert.match(
                    await evaluate("return document.querySelector('[data-no-clubs]').textContent"),
                    /Sin Clubes asignados/,
                );
                await pointerClick('[data-logout]');
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'back to login');

                // 2. Wrong password displays verbatim error in #ff3b5c.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'enc_palermo';
                    document.querySelector('input[name="contrasena"]').value = 'clave_incorrecta_2026';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !document.querySelector('[data-auth-error]').hidden"), 'login error');
                assert.equal(
                    await evaluate("return getComputedStyle(document.querySelector('[data-auth-error]')).color"),
                    'rgb(255, 59, 92)',
                );

                // 3. Encargado logs in -> token strictly in memory, club switcher shown, 40px agenda grid rendered.
                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'enc_palermo';
                    document.querySelector('input[name="contrasena"]').value = 'encargado_palermo';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-cancha-col=\"1\"]')"), 'agenda grid');
                assert.deepEqual(
                    await evaluate('return {local: localStorage.length, session: sessionStorage.length}'),
                    {local: 0, session: 0},
                );
                assert.equal(
                    await evaluate('return window.location.search'),
                    `?vista=agenda&club=palermo&fecha=${clock.proximo_habil}`,
                );

                // All club, view, and day switches use <a data-nav-widget>.
                const navCheck = await evaluate(`
                    const views = [...document.querySelectorAll('.e-views > *')];
                    const clubs = [...document.querySelectorAll('[data-club-switcher] > *')];
                    const days = [...document.querySelectorAll('.e-day-nav > *')];
                    const all = [...views, ...clubs, ...days];
                    return {
                        clubCount: clubs.length,
                        dayCount: days.length,
                        allNavWidgets: all.every(el => el.tagName === 'A' && el.hasAttribute('data-nav-widget')),
                        clubHeader: document.querySelector('[data-agenda-club]').textContent,
                        fechaText: document.querySelector('[data-agenda-fecha]').textContent,
                    };
                `);
                assert.equal(navCheck.clubCount, 2);
                assert.equal(navCheck.dayCount, 3);
                assert.equal(navCheck.allNavWidgets, true);
                assert.equal(navCheck.clubHeader, 'Pádel Palermo');
                assert.notEqual(navCheck.fechaText.trim(), 'Hoy');
                assert.ok(navCheck.fechaText.length > 8);

                // Verify 40px slot height, 2 court columns, a_nombre_de vs titular display, and Partida 2/4 badge.
                const gridMeta = await evaluate(`
                    const slot = document.querySelector('.e-slot');
                    const cols = [...document.querySelectorAll('.e-col')];
                    const res1 = document.querySelector('[data-res-cancha="1"][data-res-inicio="19:00"]');
                    const res2 = document.querySelector('[data-res-cancha="2"][data-res-inicio="18:00"]');
                    return {
                        slotHeight: slot.getBoundingClientRect().height,
                        colCount: cols.length,
                        res1Height: res1.getBoundingClientRect().height,
                        res1Text: res1.textContent,
                        res1Partida: res1.querySelector('[data-res-partida]')?.textContent ?? null,
                        res2Height: res2.getBoundingClientRect().height,
                        res2Text: res2.textContent,
                    };
                `);
                assert.equal(gridMeta.slotHeight, 40);
                assert.equal(gridMeta.colCount, 2);
                assert.equal(gridMeta.res1Height, 116); // 3 * 40 - 4
                assert.match(gridMeta.res1Text, /ana/);
                assert.equal(gridMeta.res1Partida, '2/4');
                assert.equal(gridMeta.res2Height, 76); // 2 * 40 - 4
                assert.match(gridMeta.res2Text, /Teléfono Laura/);
                assert.doesNotMatch(gridMeta.res2Text, /enc_palermo/);

                // 4. Switch clubs via <a data-nav-widget> + popstate Back + Ctrl+click new tab.
                await pointerClick('[data-club-switch="hollywood"]');
                await until(() => evaluate("return document.querySelector('[data-agenda-club]')?.textContent === 'Hollywood Pádel'"), 'switched to hollywood');
                assert.equal(
                    await evaluate('return window.location.search'),
                    `?vista=agenda&club=hollywood&fecha=${clock.proximo_habil}`,
                );

                // Ctrl+click back to palermo opens a new tab without changing current tab.
                const pagesBefore = (await pages()).length;
                await pointerClick('[data-club-switch="palermo"]', {modifiers: 2});
                await until(async () => (await pages()).length === pagesBefore + 1, 'ctrl+click new tab');
                const openedPages = await pages();
                assert.ok(
                    openedPages.some(p => p.url.includes(`/clubes?vista=agenda&club=palermo&fecha=${clock.proximo_habil}`)),
                );

                // History Back returns to palermo via popstate.
                await evaluate('window.history.back()');
                await until(() => evaluate("return document.querySelector('[data-agenda-club]')?.textContent === 'Pádel Palermo'"), 'popstate back to palermo');

                // 5. Navigate to Today via nav widget -> date text includes date (never bare "Hoy").
                await pointerClick('[data-day-today]');
                await until(() => evaluate(`return window.location.search.includes('fecha=${clock.hoy}')`), 'navigated to hoy');
                const hoyText = await evaluate("return document.querySelector('[data-agenda-fecha]').textContent");
                assert.notEqual(hoyText.trim(), 'Hoy');
                assert.ok(hoyText.length > 8);

                // Navigate back to proximo_habil via popstate.
                await evaluate('window.history.back()');
                await until(() => evaluate(`return window.location.search.includes('fecha=${clock.proximo_habil}') && !!document.querySelector('[data-cancha-col="1"]')`), 'back to proximo_habil');

                // 6. Click free Bloque on Cancha 1 at 21:00 -> modal opens prefilled; adjust to Cancha 2, duration 1 h 30, start 20:00, a_nombre_de -> Reservar!
                await pointerClick('[data-cancha="1"][data-hora="21:00"]');
                await until(() => evaluate("return !!document.querySelector('[data-reserva-modal]')"), 'new booking modal');

                const modalCheck = await evaluate(`
                    const freeChip = document.querySelector('[data-modal-hora="21:30"]');
                    const busyChip = document.querySelector('[data-modal-hora="19:00"]');
                    return {
                        cancha1Selected: document.querySelector('[data-modal-cancha="1"]').classList.contains('on'),
                        chip2100Selected: document.querySelector('[data-modal-hora="21:00"]').classList.contains('on'),
                        freeColor: getComputedStyle(freeChip).color,
                        busyDisabled: busyChip.disabled,
                    };
                `);
                assert.equal(modalCheck.cancha1Selected, true);
                assert.equal(modalCheck.chip2100Selected, true);
                assert.equal(modalCheck.freeColor, 'rgb(57, 255, 20)');
                assert.equal(modalCheck.busyDisabled, true);

                // Switch to Cancha 2 (where 20:00 is free in neon), increase duration to 1 h 30 (3 blocks), choose 20:00, type a_nombre_de -> submit.
                await pointerClick('[data-modal-cancha="2"]');
                await pointerClick('[data-modal-dur="1"]');
                await until(() => evaluate("return document.querySelector('[data-modal-dur-text]')?.textContent === '1 h 30'"), 'duration 1h30');
                assert.equal(
                    await evaluate("return getComputedStyle(document.querySelector('[data-modal-hora=\"20:00\"]')).color"),
                    'rgb(57, 255, 20)',
                );
                await pointerClick('[data-modal-hora="20:00"]');
                await evaluate(`
                    const input = document.querySelector('input[name="a_nombre_de"]');
                    input.value = 'Martín Sosa';
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-modal-submit]');
                await until(() => evaluate("return !document.querySelector('[data-reserva-modal]') && !!document.querySelector('[data-res-cancha=\"2\"][data-res-inicio=\"20:00\"]')"), 'new reservation visible');

                const newResMeta = await evaluate(`
                    const el = document.querySelector('[data-res-cancha="2"][data-res-inicio="20:00"]');
                    return {height: el.getBoundingClientRect().height, text: el.textContent};
                `);
                assert.equal(newResMeta.height, 116); // 3 * 40 - 4
                assert.match(newResMeta.text, /Martín Sosa/);
                assert.match(newResMeta.text, /20:00–21:30/);

                // 6b. Drag across free blocks on Cancha 1 (15:00 -> 16:00) -> live .sel highlight -> simple popover -> step Fin − -> Reservar.
                const startBox = await elementCenter('[data-cancha="1"][data-hora="15:00"]');
                await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: startBox.x, y: startBox.y});
                await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: startBox.x, y: startBox.y, button: 'left', clickCount: 1});
                const endBox = await elementCenter('[data-cancha="1"][data-hora="16:00"]');
                await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: endBox.x, y: endBox.y, buttons: 1});

                const dragSel = await evaluate(`
                    return {
                        s1500: document.querySelector('[data-cancha="1"][data-hora="15:00"]').classList.contains('sel'),
                        s1530: document.querySelector('[data-cancha="1"][data-hora="15:30"]').classList.contains('sel'),
                        s1600: document.querySelector('[data-cancha="1"][data-hora="16:00"]').classList.contains('sel'),
                    };
                `);
                assert.deepEqual(dragSel, {s1500: true, s1530: true, s1600: true});

                await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: endBox.x, y: endBox.y, button: 'left', clickCount: 1});
                await until(() => evaluate("return !!document.querySelector('[data-reserva-popover]') && !document.querySelector('[data-reserva-modal]')"), 'drag create popover');

                const dragPopMeta = await evaluate(`
                    return {
                        ini: document.querySelector('[data-step-value="ini"]').textContent,
                        fin: document.querySelector('[data-step-value="fin"]').textContent,
                        dur: document.querySelector('[data-pop-dur]').textContent,
                        hasDraft: !!document.querySelector('[data-agenda-draft]'),
                    };
                `);
                assert.deepEqual(dragPopMeta, {ini: '15:00', fin: '16:30', dur: '1 h 30', hasDraft: true});

                await pointerClick('[data-step="fin:-1"]');
                await until(() => evaluate("return document.querySelector('[data-step-value=\"fin\"]')?.textContent === '16:00'"), 'fin stepped to 16:00');
                await evaluate(`
                    const input = document.querySelector('[data-reserva-popover] input[name="a_nombre_de"]');
                    input.value = 'Drag Doble';
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-pop-submit]');
                await until(() => evaluate("return !document.querySelector('[data-reserva-popover]') && !!document.querySelector('[data-res-cancha=\"1\"][data-res-inicio=\"15:00\"]')"), 'drag reservation created');
                const dragResMeta = await evaluate(`
                    const el = document.querySelector('[data-res-cancha="1"][data-res-inicio="15:00"]');
                    return {height: el.getBoundingClientRect().height, text: el.textContent};
                `);
                assert.equal(dragResMeta.height, 76); // 2 * 40 - 4
                assert.match(dragResMeta.text, /Drag Doble/);
                assert.match(dragResMeta.text, /15:00–16:00/);

                // 7. Click ana's reservation (19:00 Cancha 1 with Partida 2/4) -> edit popover -> step Inicio +1 & Fin +1 -> Guardar (cambiar_horario_reserva) -> then Cancelar reserva.
                await pointerClick('[data-res-cancha="1"][data-res-inicio="19:00"]');
                await until(() => evaluate("return !!document.querySelector('[data-reserva-popover]')"), 'reserva popover');
                const popMeta = await evaluate(`
                    const pop = document.querySelector('[data-reserva-popover]');
                    const cancelBtn = document.querySelector('[data-pop-cancel]');
                    const resEl = document.querySelector('[data-res-cancha="1"][data-res-inicio="19:00"]');
                    return {
                        text: pop.textContent,
                        cancelColor: getComputedStyle(cancelBtn).color,
                        ini: document.querySelector('[data-step-value="ini"]').textContent,
                        fin: document.querySelector('[data-step-value="fin"]').textContent,
                        editingClass: resEl.classList.contains('editing'),
                        hasDraft: !!document.querySelector('[data-agenda-draft]'),
                        hasSave: !!document.querySelector('[data-pop-save]'),
                    };
                `);
                assert.match(popMeta.text, /ana/);
                assert.match(popMeta.text, /Partida: 2\/4 anotados/);
                assert.equal(popMeta.cancelColor, 'rgb(255, 59, 92)');
                assert.equal(popMeta.ini, '19:00');
                assert.equal(popMeta.fin, '20:30');
                assert.equal(popMeta.editingClass, true);
                assert.equal(popMeta.hasDraft, true);
                assert.equal(popMeta.hasSave, true);

                await pointerClick('[data-step="ini:1"]');
                await pointerClick('[data-step="fin:1"]');
                await until(() => evaluate("return document.querySelector('[data-step-value=\"ini\"]')?.textContent === '19:30' && document.querySelector('[data-step-value=\"fin\"]')?.textContent === '21:00'"), 'stepped to 19:30-21:00');
                await pointerClick('[data-pop-save]');
                await until(() => evaluate("return !document.querySelector('[data-reserva-popover]') && !document.querySelector('[data-res-cancha=\"1\"][data-res-inicio=\"19:00\"]') && !!document.querySelector('[data-res-cancha=\"1\"][data-res-inicio=\"19:30\"]')"), 'reservation rescheduled to 19:30');

                const movedMeta = await evaluate(`
                    const el = document.querySelector('[data-res-cancha="1"][data-res-inicio="19:30"]');
                    return {
                        height: el.getBoundingClientRect().height,
                        text: el.textContent,
                        partida: el.querySelector('[data-res-partida]')?.textContent ?? null,
                    };
                `);
                assert.equal(movedMeta.height, 116); // 3 * 40 - 4
                assert.match(movedMeta.text, /ana/);
                assert.match(movedMeta.text, /19:30–21:00/);
                assert.equal(movedMeta.partida, '2/4');

                await pointerClick('[data-res-cancha="1"][data-res-inicio="19:30"]');
                await until(() => evaluate("return !!document.querySelector('[data-reserva-popover]')"), 'moved reserva popover');
                await pointerClick('[data-pop-cancel]');
                await until(() => evaluate("return !document.querySelector('[data-res-cancha=\"1\"][data-res-inicio=\"19:30\"]')"), 'ana reservation canceled');

                // 8. Check closed day (navigate to proximo_domingo via URL/history) + mobile viewport (390px).
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `${origin}/clubes?vista=agenda&club=palermo&fecha=${clock.proximo_domingo}`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'reload clears memory session');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'enc_palermo';
                    document.querySelector('input[name="contrasena"]').value = 'encargado_palermo';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-agenda-closed]')"), 'closed sunday message');

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});

test('Front de Clubes E2E (#29): nav widget to Canchas y Horario, add/rename Cancha, update/clear Horario (24:00 & verbatim errors), reflected on Agenda', {
    timeout: 90000,
    skip: skipBrowser,
}, async () => {
    await withPadelDatabase(async ({pool, config}) => {
        const validatedPool = createValidatedPool(padelSystem, pool);
        await loadTabData(padelSystem, validatedPool, dataDir);

        const {rows: [clock]} = await validatedPool.query(
            `SELECT (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(1, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 6
                LIMIT 1
            ) AS proximo_sabado,
            (
                SELECT (localtimestamp::date + offset_dias)
                FROM generate_series(1, 14) AS offset_dias
                WHERE EXTRACT(ISODOW FROM (localtimestamp::date + offset_dias))::int = 7
                LIMIT 1
            ) AS proximo_domingo`,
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
                await send('Page.navigate', {url: `${origin}/clubes?vista=agenda&club=palermo&fecha=${clock.proximo_domingo}`});
                await until(() => evaluate("return !!document.querySelector('[data-auth-form=\"login\"]')"), 'login form');

                await evaluate(`
                    document.querySelector('input[name="usuario"]').value = 'enc_palermo';
                    document.querySelector('input[name="contrasena"]').value = 'encargado_palermo';
                    document.querySelector('[data-auth-form]').requestSubmit();
                `);
                await until(() => evaluate("return !!document.querySelector('[data-agenda-closed]')"), 'palermo sunday closed initially');

                // Navigate to Canchas y Horario via <a data-nav-widget>.
                const navAttr = await evaluate(`
                    const link = document.querySelector('[data-vista="config"]');
                    return !!link && link.tagName === 'A' && link.hasAttribute('data-nav-widget');
                `);
                assert.equal(navAttr, true);
                await pointerClick('[data-vista="config"]');
                await until(() => evaluate("return !!document.querySelector('[data-config-canchas]') && !!document.querySelector('[data-horario-row=\"7\"]')"), 'config view loaded');
                assert.equal(
                    await evaluate('return window.location.search'),
                    `?vista=config&club=palermo&fecha=${clock.proximo_domingo}`,
                );

                // Admin delete note visible.
                assert.match(
                    await evaluate("return document.querySelector('[data-canchas-delete-note]').textContent"),
                    /Administrador/,
                );

                // 1. Add Cancha 3 and rename Cancha 2.
                await evaluate(`
                    const newName = document.querySelector('[data-cancha-new-nombre]');
                    newName.value = 'Cancha Panorámica';
                    newName.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-cancha-add-submit]');
                await until(() => evaluate("return !!document.querySelector('[data-cancha-row=\"3\"]')"), 'cancha 3 added');

                await evaluate(`
                    const rename2 = document.querySelector('[data-cancha-nombre-input="2"]');
                    rename2.value = 'Cancha Techada';
                    rename2.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-cancha-save="2"]');
                await until(() => evaluate("return !!document.querySelector('[data-cancha-ok=\"2\"]')"), 'cancha 2 renamed');

                // 2. Invalid Horario (cierre <= apertura) shows verbatim backend error in #ff3b5c.
                await evaluate(`
                    const ap = document.querySelector('[data-horario-apertura="7"]');
                    const ci = document.querySelector('[data-horario-cierre="7"]');
                    ap.value = '22:00';
                    ap.dispatchEvent(new Event('input', {bubbles: true}));
                    ci.value = '10:00';
                    ci.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-horario-save="7"]');
                await until(() => evaluate("return !!document.querySelector('[data-horario-error=\"7\"]')"), 'sunday error');
                const errMeta = await evaluate(`
                    const el = document.querySelector('[data-horario-error="7"]');
                    return {text: el.textContent, color: getComputedStyle(el).color};
                `);
                assert.equal(errMeta.text, 'El cierre debe ser posterior a la apertura.');
                assert.equal(errMeta.color, 'rgb(255, 59, 92)');

                // 3. Open Sunday (7) from 10:00 to 24:00.
                await evaluate(`
                    const ap = document.querySelector('[data-horario-apertura="7"]');
                    const ci = document.querySelector('[data-horario-cierre="7"]');
                    ap.value = '10:00';
                    ap.dispatchEvent(new Event('input', {bubbles: true}));
                    ci.value = '24:00';
                    ci.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                await pointerClick('[data-horario-save="7"]');
                await until(() => evaluate("return document.querySelector('[data-horario-status=\"7\"]')?.textContent === '10:00–24:00'"), 'sunday saved 10:00-24:00');

                // 4. Clear Saturday (6) via Cerrado button.
                await pointerClick('[data-horario-clear="6"]');
                await until(() => evaluate("return document.querySelector('[data-horario-status=\"6\"]')?.textContent === 'Cerrado'"), 'saturday cleared');

                // 5. Navigate back to Agenda via <a data-nav-widget> -> Sunday is open 10:00..24:00 with 3 courts (including renamed Cancha Techada and Cancha Panorámica).
                await pointerClick('[data-vista="agenda"]');
                await until(() => evaluate("return !!document.querySelector('[data-cancha-col=\"3\"]')"), 'agenda updated with cancha 3');

                const agendaSummary = await evaluate(`
                    const headers = [...document.querySelectorAll('[data-cancha-header]')].map(el => el.textContent);
                    const slotsC1 = [...document.querySelectorAll('[data-cancha="1"]')].map(el => el.dataset.hora);
                    return {
                        headers,
                        firstHora: slotsC1[0],
                        lastHora: slotsC1[slotsC1.length - 1],
                        slotCount: slotsC1.length,
                    };
                `);
                assert.deepEqual(agendaSummary.headers, ['Cancha 1', 'Cancha Techada', 'Cancha Panorámica']);
                assert.equal(agendaSummary.firstHora, '10:00');
                assert.equal(agendaSummary.lastHora, '23:30');
                assert.equal(agendaSummary.slotCount, 28);

                // Navigate to Saturday -> shows closed message.
                await pointerClick(`[data-day-prev="${clock.proximo_sabado}"]`);
                await until(() => evaluate("return !!document.querySelector('[data-agenda-closed]')"), 'saturday closed on agenda');

                assert.deepEqual(errors, []);
            });
        } finally {
            await started.close();
        }
    });
});
