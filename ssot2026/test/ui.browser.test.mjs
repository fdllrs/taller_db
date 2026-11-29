import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {writeFile} from 'node:fs/promises';
import {withTestDatabase} from './helpers/database.mjs';
import {withBrowser, until} from './helpers/browser.mjs';
import {initializeUsers} from '../dist/backend/bootstrap.js';
import {createAuthentication, registerAuthApi} from '../dist/backend/auth.js';
import {registerEntityApi} from '../dist/backend/api.js';
import {registerEntityEvents} from '../dist/backend/entity-events.js';
import {exampleSystem} from '../dist/backend/system.js';

test('table navigation and spreadsheet work with the real API', {timeout: 90000}, async () => {
    await withTestDatabase(async ({pool}) => {
        await initializeUsers(exampleSystem, pool, {username: 'browser', password: 'browser-test-password'});
        await pool.query("INSERT INTO ssot.planes (plan, descripcion) SELECT i, 'Plan ' || i FROM generate_series(1,201) i");
        await pool.query("INSERT INTO ssot.departamentos (cod_dep, departamento) VALUES ('DC', 'Computación')");
        await pool.query("INSERT INTO ssot.materias (cod_mat, cod_dep, materia, plan, obligatoria) VALUES ('ALG', 'DC', 'Algoritmos', 150, true)");
        await pool.query("INSERT INTO ssot.estudiantes (legajo, nombre) VALUES ('E001', 'Estudiante')");
        await pool.query("INSERT INTO ssot.enrolamientos (legajo, cod_mat, cod_dep, año, cuatrimestre, nota, regularidad) VALUES ('E001', 'ALG', 'DC', 2026, '1C', 8, 'Regular')");
        const app = express(), auth = createAuthentication(exampleSystem, pool, 'browser-test-secret-with-at-least-32-bytes');
        const loginRequests = [];
        app.use('/api/auth/login', (req, _res, next) => { loginRequests.push(req.method); next(); });
        const publish = registerEntityEvents(exampleSystem, app, auth);
        registerAuthApi(exampleSystem, app, pool, auth);
        registerEntityApi(exampleSystem, app, pool, auth, publish);
        app.use('/assets', express.static('dist/frontend'));
        app.use(express.static('src/frontend/public'));
        const server = await new Promise(resolve => { const server = app.listen(0, '127.0.0.1', () => resolve(server)); });
        try {
            await withBrowser(async ({send, evaluate, errors, pages}) => {
                const origin = `http://127.0.0.1:${server.address().port}`;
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
                async function checkHeaderControls() {
                    const layout = await evaluate(`
                        const header=document.querySelector('thead .selection-col input').getBoundingClientRect();
                        const row=document.querySelector('tbody .selection-col input').getBoundingClientRect();
                        const left=(document.querySelector('thead .pinned-col') ?? document.querySelector('thead .selection-col')).getBoundingClientRect().right;
                        const right=document.querySelector('thead .row-actions').getBoundingClientRect().left;
                        return {alignment: Math.abs(header.left-row.left),
                            selectionWidth: document.querySelector('thead .selection-col').getBoundingClientRect().width,
                            cues: [...document.querySelectorAll('.scroll-cue')].filter(button=>!button.disabled).map(button=>{
                                const box=button.getBoundingClientRect();
                                return {withinData: box.left >= left-1 && box.right <= right+1,
                                    clickable: document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('.scroll-cue') === button};
                            })};`);
                    assert.ok(layout.alignment < 1, JSON.stringify(layout));
                    assert.equal(layout.selectionWidth, 44);
                    assert.ok(layout.cues.every(cue=>cue.withinData && cue.clickable), JSON.stringify(layout));
                }
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await send('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
                await until(() => evaluate("return typeof document.querySelector('#login-form')?.onsubmit === 'function'"));
                assert.equal(await evaluate("return !document.querySelector('#authentication').hidden && !document.querySelector('#identity-form').hidden && document.querySelector('#login-form').hidden && !document.querySelector('dialog[open]')"), true);
                await evaluate("document.querySelector('#login-user').value='missing-user'; document.querySelector('#identity-form').requestSubmit();");
                assert.equal(loginRequests.length, 0);
                assert.equal(await evaluate("return document.activeElement.id === 'login-password' && document.querySelector('#identity-form').hidden && !document.querySelector('#login-form').hidden"), true);
                await evaluate("document.querySelector('#login-password').value='browser-test-password'; document.querySelector('#login-form').requestSubmit();");
                await until(() => evaluate("return !document.querySelector('#login-password').disabled && document.querySelector('#auth-status').textContent !== ''"));
                const unknownUserError = await evaluate("return document.querySelector('#auth-status').textContent");
                assert.equal(unknownUserError, 'No existe usuario con esas credenciales.');
                assert.equal(await evaluate("return document.querySelector('#login-password').value"), '');
                await evaluate("document.querySelector('#login-password').value='discard-me'; document.querySelector('#change-identity').click()");
                assert.equal(await evaluate("return !document.querySelector('#identity-form').hidden && document.activeElement.id === 'login-user' && document.querySelector('#login-password').value === ''"), true);
                await evaluate("document.querySelector('#login-user').value='browser'; document.querySelector('#identity-form').requestSubmit(); document.querySelector('#login-password').value='wrong'; document.querySelector('#login-form').requestSubmit();");
                await until(() => evaluate("return !document.querySelector('#login-password').disabled && document.querySelector('#auth-status').textContent !== ''"));
                assert.equal(await evaluate("return document.querySelector('#auth-status').textContent"), unknownUserError);
                await evaluate("document.querySelector('#show-recovery').click()");
                assert.equal(await evaluate("return !document.querySelector('#recovery-form').hidden && document.querySelector('#recover-user').value === 'browser' && !document.querySelector('dialog[open]')"), true);
                await evaluate("document.querySelector('#show-login').click(); document.querySelector('#login-password').value='browser-test-password'; document.querySelector('#login-form').requestSubmit();");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && !!document.querySelector('table')"));
                assert.equal(await evaluate("return document.querySelectorAll('#login-form h3').length"), 0);
                assert.deepEqual(await evaluate(`return import('/assets/value-field.js').then(({createValueField}) => {
                    const column={name:'choice',label:'Choice',type:'regularidad',nullable:true,optionalOnUpdate:false,constraints:{minLength:null,maxLength:null,options:['Libre','Regular']}};
                    const nullable=createValueField(column,null), required=createValueField({...column,nullable:false});
                    const bool=createValueField({...column,type:'boolean'},false);
                    return {value:nullable.read(),none:nullable.input.options[0].text,
                        checkboxes:nullable.field.querySelectorAll('input[type=checkbox]').length,
                        optionalValid:nullable.input.checkValidity(),requiredValid:required.input.checkValidity(),falseValue:bool.read()};
                })`), {value:null,none:'Ninguna',checkboxes:0,optionalValid:true,requiredValid:false,falseValue:false});
                await evaluate("document.querySelector('#open-tables').click()");
                assert.equal(await evaluate("return document.querySelector('#tables-panel').matches(':modal')"), true);
                await evaluate("const input=document.querySelector('#table-search'); input.value='planes'; input.dispatchEvent(new Event('input'))");
                assert.deepEqual(await evaluate("return [...document.querySelectorAll('#table-list [data-nav-widget]')].filter(b=>!b.hidden).map(b=>b.textContent)"), ['Planes de Estudio']);
                assert.equal(await evaluate("return document.querySelectorAll('#table-list button').length === 0 && [...document.querySelectorAll('#table-list > *')].every(el => el.tagName === 'A' && el.hasAttribute('data-nav-widget') && el.getAttribute('href')?.startsWith('?entity='))"), true);
                await evaluate("document.querySelector('[data-entity=planes]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Planes de Estudio'"));
                assert.equal(await evaluate("return document.querySelector('#table-list [data-entity=planes]').getAttribute('aria-current')"), 'page');
                assert.equal(await evaluate("return document.querySelectorAll('#table-list [aria-current]').length"), 1);
                assert.equal(await evaluate("return document.querySelector('#tables-panel').open"), false);
                assert.equal(await evaluate("return document.querySelectorAll('tbody tr').length"), 10);
                await evaluate(`document.querySelector('[aria-label^="Filtrar por columnas"]').click();
                    const input=document.querySelector('.column-filters [name=plan]');
                    input.closest('fieldset').previousElementSibling.querySelector('input').click();
                    input.value='201'; document.querySelector('.column-filters form').requestSubmit();`);
                await until(() => evaluate("return !document.querySelector('.column-filters') && document.querySelectorAll('tbody tr').length === 1"));
                assert.equal(await evaluate("return document.querySelector('tbody [name=plan]').value"), '201');
                await evaluate(`document.querySelector('[aria-label^="Filtrar por columnas"]').click();
                    [...document.querySelectorAll('.column-filters button')].find(b=>b.textContent==='Quitar filtros').click();
                    document.querySelector('.column-filters form').requestSubmit();`);
                await until(() => evaluate("return !document.querySelector('.column-filters') && document.querySelectorAll('tbody tr').length === 10"));
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 500, deviceScaleFactor: 1, mobile: true});
                await evaluate("const scroll=document.querySelector('.table-scroll'); scroll.scrollTop=100; scroll.scrollLeft=100;");
                await until(() => evaluate("return document.querySelector('.table-scroll').scrollTop > 0"));
                const geometry = await evaluate(`
                    const scroll=document.querySelector('.table-scroll'), bounds=scroll.getBoundingClientRect();
                    return {overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                        header: Math.abs(document.querySelector('thead th').getBoundingClientRect().top - bounds.top),
                        selection: Math.abs(document.querySelector('tbody .selection-col').getBoundingClientRect().left - bounds.left),
                        actions: Math.abs(document.querySelector('tbody .row-actions').getBoundingClientRect().right - bounds.right),
                        controls: document.querySelector('.sheet-controls').getBoundingClientRect().bottom <= bounds.top,
                        bottom: innerHeight - bounds.bottom, horizontal: scroll.scrollWidth > scroll.clientWidth};
                `);
                assert.equal(geometry.overflow, false);
                assert.equal(geometry.controls, true);
                assert.equal(geometry.horizontal, true);
                for (const key of ['header', 'selection', 'actions']) assert.ok(geometry[key] <= 2, JSON.stringify(geometry));
                assert.ok(geometry.bottom <= 10, JSON.stringify(geometry));
                assert.equal(await evaluate("return [...document.querySelectorAll('tbody button')].every(b=>b.getAttribute('aria-label') && b.getBoundingClientRect().height >= 44)"), true);
                await evaluate("document.querySelector('th[data-column=descripcion] .column-pin').click()");
                await until(() => evaluate("return document.querySelector('th.pinned-col')?.dataset.column === 'descripcion'"));
                assert.equal(await evaluate("return document.querySelectorAll('th[aria-sort=ascending], th[aria-sort=descending]').length"), 0);
                await evaluate("const scroll=document.querySelector('.table-scroll'); scroll.scrollLeft=scroll.scrollWidth; scroll.scrollTop=100");
                await until(() => evaluate(`const cell=document.querySelector('tbody .pinned-col').getBoundingClientRect();
                    return Math.abs(cell.left-document.querySelector('tbody .selection-col').getBoundingClientRect().right) < 2`));
                assert.equal(await evaluate(`const pinned=document.querySelector('tbody .pinned-col').getBoundingClientRect();
                    const actions=document.querySelector('tbody .row-actions').getBoundingClientRect();
                    return pinned.right < actions.left && document.documentElement.scrollWidth <= document.documentElement.clientWidth`), true);
                await send('Emulation.setDeviceMetricsOverride', {width: 320, height: 700, deviceScaleFactor: 1, mobile: true});
                await until(() => evaluate(`const pinned=document.querySelector('tbody .pinned-col').getBoundingClientRect();
                    return pinned.right < document.querySelector('tbody .row-actions').getBoundingClientRect().left && document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
                await checkHeaderControls();
                await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
                await until(() => evaluate("const scroll=document.querySelector('.table-scroll'); return document.querySelector('#workspace').classList.contains('docked') && scroll.scrollWidth <= scroll.clientWidth"));
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 500, deviceScaleFactor: 1, mobile: true});
                // Paging, editing and adding reuse the existing editors while retaining the pin.
                await evaluate("document.querySelector('.pagination [aria-label=Siguiente]').click()");
                await until(() => evaluate("return document.querySelector('tbody [name=plan]')?.value === '11'"));
                assert.equal(await evaluate("return document.querySelector('tbody .pinned-col [name=descripcion]').value"), 'Plan 11');
                await evaluate("const input=document.querySelector('tbody .pinned-col [name=descripcion]'); input.value='Edited while pinned'; input.dispatchEvent(new Event('change',{bubbles:true}))");
                await until(async () => (await pool.query('SELECT descripcion FROM ssot.planes WHERE plan=11')).rows[0]?.descripcion === 'Edited while pinned');
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('tbody .pinned-col [name=descripcion]')?.value === 'Edited while pinned'"));
                await evaluate("document.querySelector('[aria-label=\"Agregar fila\"]').click(); document.querySelector('tr.new-row [name=descripcion]').value='Keep draft'; document.querySelector('th[data-column=plan] .column-pin').click()");
                assert.equal(await evaluate("return document.querySelector('tr.new-row [name=descripcion]').value"), 'Keep draft');
                assert.equal(await evaluate("return document.querySelectorAll('th.pinned-col').length === 1 && document.querySelector('tr.new-row .pinned-col').dataset.column === 'plan'"), true);
                await evaluate("document.querySelector('tr.new-row [aria-label=Cancelar]').click(); document.querySelector('#confirm-ok').click()");
                await until(() => evaluate("return !document.querySelector('tr.new-row')"));
                await evaluate("document.querySelector('th[data-column=plan] .column-label').click()");
                await until(() => evaluate("return document.querySelector('th[data-column=plan]').getAttribute('aria-sort') === 'ascending' && document.querySelector('tbody [name=plan]')?.value === '1'"));
                await evaluate("document.querySelector('th[data-column=plan] .column-pin').click()");
                assert.equal(await evaluate("return document.querySelectorAll('.pinned-col').length"), 0);
                assert.deepEqual(await evaluate("return [...document.querySelectorAll('thead [data-column]')].map(cell=>cell.dataset.column)"), ['plan','descripcion']);
                await evaluate("document.querySelector('.table-scroll').scrollLeft=0");
                await until(() => evaluate("return document.querySelector('.scroll-cue[data-direction=left]').disabled && !document.querySelector('.scroll-cue[data-direction=right]').disabled"));
                assert.equal(await evaluate("return getComputedStyle(document.querySelector('.scroll-cue[data-direction=right]')).visibility"), 'visible');
                await checkHeaderControls();
                await evaluate("document.querySelector('.scroll-cue[data-direction=right]').click()");
                await until(() => evaluate("return document.querySelector('.table-scroll').scrollLeft > 0 && !document.querySelector('.scroll-cue[data-direction=left]').disabled"));
                await evaluate("const scroll=document.querySelector('.table-scroll'); scroll.scrollLeft=(scroll.scrollWidth-scroll.clientWidth)/2");
                await until(() => evaluate("return [...document.querySelectorAll('.scroll-cue')].every(button=>!button.disabled)"));
                await checkHeaderControls();
                await evaluate("document.querySelector('.table-scroll').scrollLeft=1e6");
                await until(() => evaluate("return document.querySelector('.scroll-cue[data-direction=right]').disabled && !document.querySelector('.scroll-cue[data-direction=left]').disabled"));
                await checkHeaderControls();
                await evaluate("document.querySelector('.scroll-cue[data-direction=left]').click()");
                await until(() => evaluate("return !document.querySelector('.scroll-cue[data-direction=right]').disabled"));
                if (process.env.UI_SCREENSHOT) {
                    const {data} = await send('Page.captureScreenshot');
                    await writeFile(process.env.UI_SCREENSHOT, Buffer.from(data, 'base64'));
                }
                await evaluate("document.querySelector('#open-tables').click()");
                await send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
                await until(() => evaluate("return !document.querySelector('#tables-panel').open"));
                await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
                await until(() => evaluate("return document.querySelector('#workspace').classList.contains('docked')"));
                assert.equal(await evaluate("return document.querySelector('#open-tables').hidden && !document.querySelector('#tables-panel').matches(':modal')"), true);
                // Ctrl+click and middle-click on menu nav widgets open target entity in a new tab without leaving current view.
                await evaluate("const input=document.querySelector('#table-search'); input.value=''; input.dispatchEvent(new Event('input'))");
                await pointerClick('#table-list [data-entity=materias]', {modifiers: 2});
                await until(async () => (await pages()).some(page => page.url === `${origin}/?entity=materias`));
                assert.equal(await evaluate("return document.querySelector('.sheet-heading h2')?.textContent"), 'Planes de Estudio');
                await pointerClick('#table-list [data-entity=departamentos]', {button: 'middle'});
                await until(async () => (await pages()).some(page => page.url === `${origin}/?entity=departamentos`));
                assert.equal(await evaluate("return document.querySelector('.sheet-heading h2')?.textContent"), 'Planes de Estudio');
                assert.equal(await evaluate("const scroll=document.querySelector('.table-scroll'); return scroll.scrollWidth <= scroll.clientWidth"), true);
                assert.equal(await evaluate("return getComputedStyle(document.querySelector('tbody .row-actions .action-label')).display !== 'none'"), true);
                await until(() => evaluate("return [...document.querySelectorAll('.scroll-cue')].every(button=>getComputedStyle(button).display === 'none')"));
                // Long API labels must make docking depend on content, not just screen size.
                await evaluate("document.querySelector('#table-list [data-entity=planes]').textContent='A very long table label '.repeat(20)");
                await until(() => evaluate("return !document.querySelector('#workspace').classList.contains('docked')"));
                await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
                await until(() => evaluate("return !document.querySelector('#open-tables').hidden"));
                // Wide populated sheets must scroll inside their viewport, never the page.
                for (const [entity, label] of [['materias', 'Materias'], ['enrolamientos', 'Inscripciones']]) {
                    await evaluate(`document.querySelector('[data-entity=${entity}]').click()`);
                    await until(() => evaluate(`return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === '${label}'`));
                    if (entity === 'materias') {
                        await until(() => evaluate("return document.querySelector('tbody tr input[role=combobox][name=plan]')?.value === 'Plan 150' && document.querySelector('tbody tr input[role=combobox][name=cod_dep]')?.value === 'Computación'"));
                    }
                    for (const width of [320, 390]) {
                        await send('Emulation.setDeviceMetricsOverride', {width, height: 844, deviceScaleFactor: 1, mobile: true});
                        const bounds = await evaluate(`return {page: document.documentElement.scrollWidth,
                            sheet: document.querySelector('.table-scroll').scrollWidth,
                            clipped: document.querySelector('.table-scroll').clientWidth}`);
                        assert.ok(bounds.page <= width, JSON.stringify({entity, width, ...bounds}));
                        assert.ok(bounds.sheet > bounds.clipped);
                        await evaluate("const scroll=document.querySelector('.table-scroll'); scroll.scrollLeft=(scroll.scrollWidth-scroll.clientWidth)/2");
                        await until(() => evaluate("return [...document.querySelectorAll('.scroll-cue')].every(button=>!button.disabled)"));
                        await checkHeaderControls();
                    }
                    if (process.env.UI_SCREENSHOT) {
                        const {data} = await send('Page.captureScreenshot');
                        await writeFile(`${process.env.UI_SCREENSHOT}.${entity}.png`, Buffer.from(data, 'base64'));
                    }
                }
                // A required reference to an empty entity blocks insertion and links to that entity.
                // Runs last because it removes the sample rows; "Actualizar" reloads them, as no live event reports SQL changes.
                const notice = "return [document.querySelector('[aria-label=\"Agregar fila\"]').disabled, ...[...document.querySelectorAll('.reference-notice > *')].map(e=>e.getAttribute('aria-label') ?? e.textContent)]";
                await pool.query('DELETE FROM ssot.enrolamientos; DELETE FROM ssot.materias; DELETE FROM ssot.estudiantes; DELETE FROM ssot.departamentos');
                await evaluate("document.querySelector('[data-entity=enrolamientos]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Inscripciones'"));
                await evaluate("document.querySelector('[aria-label=Actualizar]').click()");
                await until(async () => !await evaluate("return document.querySelector('#workspace').disabled") && (await evaluate(notice)).length > 1);
                assert.deepEqual(await evaluate(notice), [true, '⚠ Para agregar inscripciones primero tiene que haber al menos 1 estudiante y 1 materia.', 'Ir a Estudiantes', 'Ir a Materias']);
                // Reference-notice navigation elements also use the single nav widget and open in a new tab on Ctrl+click.
                assert.equal(await evaluate("return document.querySelectorAll('.reference-notice button').length === 0 && [...document.querySelectorAll('.reference-notice > :not(span)')].every(el => el.tagName === 'A' && el.hasAttribute('data-nav-widget') && el.getAttribute('href')?.startsWith('?entity='))"), true);
                await pointerClick('.reference-notice [aria-label="Ir a Estudiantes"]', {modifiers: 2});
                await until(async () => (await pages()).some(page => page.url === `${origin}/?entity=estudiantes`));
                assert.equal(await evaluate("return document.querySelector('.sheet-heading h2')?.textContent"), 'Inscripciones');
                await evaluate("document.querySelector('.reference-notice [aria-label=\"Ir a Materias\"]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Materias'"));
                assert.deepEqual(await evaluate(notice), [true, '⚠ Para agregar materias primero tiene que haber al menos 1 departamento.', 'Ir a Departamentos']);
                await pool.query("INSERT INTO ssot.departamentos (cod_dep, departamento) VALUES ('D1', 'Computación')");
                await evaluate("document.querySelector('[aria-label=Actualizar]').click()");
                await until(async () => !await evaluate("return document.querySelector('#workspace').disabled") && (await evaluate(notice)).length === 1);
                await evaluate("document.querySelector('[aria-label=\"Agregar fila\"]').click()");
                await until(() => evaluate("return document.querySelectorAll('tr.new-row input[role=combobox]').length === 2"));
                assert.deepEqual(await evaluate("return [...document.querySelectorAll('tr.new-row input[role=combobox]')].map(input=>input.placeholder)"), ['Elegí una opción…', 'Ninguna']);
                // Remote paginated FK combobox filters live against the server as the user types.
                await evaluate("const plan=document.querySelector('tr.new-row input[role=combobox][name=plan]'); plan.focus(); plan.value='Plan 201'; plan.dispatchEvent(new Event('input', {bubbles: true}));");
                await until(() => evaluate("const list=document.getElementById(document.querySelector('tr.new-row input[role=combobox][name=plan]').getAttribute('aria-controls')); return !!list && !list.hidden && [...list.querySelectorAll('[role=option]:not([data-empty])')].map(el=>el.textContent).join(',') === 'Plan 201'"));
                await evaluate("document.querySelector('tr.new-row [aria-label=Cancelar]').click(); document.querySelector('#confirm-ok').click()");
                await until(() => evaluate("return !document.querySelector('tr.new-row')"));
                assert.deepEqual(errors, []);
                await evaluate("document.querySelector('#manage-account').click()");
                assert.equal(await evaluate("return document.querySelector('#account').matches(':modal') && !document.querySelector('#account-management').hidden && document.querySelector('#authentication').hidden"), true);
                await evaluate("document.querySelector('#close-account').click(); window.dispatchEvent(new Event('sessionexpired'))");
                assert.equal(await evaluate("return !document.querySelector('#authentication').hidden && !document.querySelector('#identity-form').hidden && document.querySelector('#workspace').hidden && document.querySelector('#login-user').value === '' && !document.querySelector('dialog[open]')"), true);
                // Opening a link URL directly in a new tab lands on that entity once authenticated.
                await send('Page.navigate', {url: `${origin}/?entity=planes`});
                await until(() => evaluate("return typeof document.querySelector('#login-form')?.onsubmit === 'function'"));
                await evaluate("document.querySelector('#login-user').value='browser'; document.querySelector('#identity-form').requestSubmit(); document.querySelector('#login-password').value='browser-test-password'; document.querySelector('#login-form').requestSubmit();");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Planes de Estudio'"));
                assert.equal(await evaluate("return document.querySelector('#table-list [data-entity=planes]').getAttribute('aria-current')"), 'page');
                assert.deepEqual(errors, []);
            });
        } finally {
            const closed = new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            await closed;
        }
    });
});

test('FK comboboxes display isName, filter while typing, filter composite keys and auto-fill parent', {timeout: 90000}, async () => {
    await withTestDatabase(async ({pool}) => {
        await initializeUsers(exampleSystem, pool, {username: 'browser', password: 'browser-test-password'});
        await pool.query("INSERT INTO ssot.pabellones (pab, pabellon, pisos) VALUES ('P1', 'Pabellón 1', 3)");
        await pool.query("INSERT INTO ssot.planes (plan, descripcion) VALUES (1, 'Plan 1'), (2, 'Plan 2')");
        await pool.query("INSERT INTO ssot.departamentos (cod_dep, departamento, pabellon) VALUES ('DC', 'Computación', 'P1'), ('DM', 'Matemática', 'P1')");
        await pool.query("INSERT INTO ssot.materias (cod_mat, cod_dep, materia, plan, obligatoria) VALUES ('ALG', 'DC', 'Algoritmos', 1, true), ('SO', 'DC', 'Sistemas Operativos', 1, true), ('CAL', 'DM', 'Cálculo', 2, false)");
        await pool.query("INSERT INTO ssot.estudiantes (legajo, nombre) VALUES ('E001', 'Ana García'), ('E002', 'Bruno Díaz')");
        await pool.query("INSERT INTO ssot.enrolamientos (legajo, cod_mat, cod_dep, año, cuatrimestre, nota, regularidad) VALUES ('E001', 'ALG', 'DC', 2026, '1C', 9, 'Regular')");
        const app = express(), auth = createAuthentication(exampleSystem, pool, 'browser-test-secret-with-at-least-32-bytes');
        const publish = registerEntityEvents(exampleSystem, app, auth);
        registerAuthApi(exampleSystem, app, pool, auth);
        registerEntityApi(exampleSystem, app, pool, auth, publish);
        app.use('/assets', express.static('dist/frontend'));
        app.use(express.static('src/frontend/public'));
        const server = await new Promise(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
        try {
            await withBrowser(async ({send, evaluate, errors}) => {
                await send('Emulation.setFocusEmulationEnabled', {enabled: true});
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false});
                await send('Page.navigate', {url: `http://127.0.0.1:${server.address().port}`});
                await until(() => evaluate("return typeof document.querySelector('#login-form')?.onsubmit === 'function'"));
                await evaluate("document.querySelector('#login-user').value='browser'; document.querySelector('#identity-form').requestSubmit(); document.querySelector('#login-password').value='browser-test-password'; document.querySelector('#login-form').requestSubmit();");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && !!document.querySelector('table')"));

                // Acceptance criterion 1: FKs show isName instead of raw code in grid cells.
                await evaluate("document.querySelector('[data-entity=enrolamientos]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Inscripciones'"));
                assert.deepEqual(await evaluate(`
                    const row = document.querySelector('tbody tr');
                    return {
                        legajo: row.querySelector('input[role=combobox][name=legajo]')?.value,
                        cod_mat: row.querySelector('input[role=combobox][name=cod_mat]')?.value,
                        cod_dep: row.querySelector('input[role=combobox][name=cod_dep]')?.value,
                    };
                `), {legajo: 'Ana García', cod_mat: 'Algoritmos', cod_dep: 'Computación'});

                // Target without isName falls back to its PK.
                await evaluate("document.querySelector('[data-entity=departamentos]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Departamentos'"));
                assert.equal(await evaluate("return document.querySelector('tbody tr input[role=combobox][name=pabellon]')?.value"), 'P1');

                // inComboBox fields appear in dropdown options while the selected cell displays isName.
                assert.deepEqual(await evaluate(`return import('/assets/row-editor.js').then(({createRowEditor}) => {
                    const entity = {
                        name: 'asignaciones', label: 'Asignaciones',
                        browsing: {clientRows: 200, pageSize: 10, bulkDeleteLimit: 500},
                        pk: ['id'],
                        columns: [
                            {name: 'id', label: 'ID', type: 'text', nullable: false, writable: true, constraints: {minLength: null, maxLength: null}},
                            {name: 'curso', label: 'Curso', type: 'text', nullable: false, writable: true, constraints: {minLength: null, maxLength: null}},
                        ],
                        inputs: [
                            {name: 'id', label: 'ID', type: 'text', nullable: false, constraints: {minLength: null, maxLength: null}, optionalOnUpdate: false},
                            {name: 'curso', label: 'Curso', type: 'text', nullable: false, constraints: {minLength: null, maxLength: null}, optionalOnUpdate: false},
                        ],
                        foreignKeys: [{
                            name: 'curso', entity: 'cursos', fields: {curso: 'codigo'},
                            displayFields: ['codigo', 'nombre', 'horas'], nameFields: ['nombre'], comboBoxFields: ['horas'],
                        }],
                        rows: [], versions: [], window: {kind: 'complete'},
                    };
                    const target = {...entity, name: 'cursos', rows: [{codigo: 'M1', nombre: 'Álgebra', horas: 6}, {codigo: 'M2', nombre: 'Física', horas: 4}]};
                    const sources = [{reference: entity.foreignKeys[0], rows: target.rows, target, load: async () => target}];
                    const editor = createRowEditor(entity, sources, {id: '1', curso: 'M1'});
                    const host = document.createElement('div');
                    host.append(editor.cells[1].field);
                    document.body.append(host);
                    const input = host.querySelector('input[role=combobox]');
                    const initialValue = input.value;
                    input.focus();
                    const list = document.getElementById(input.getAttribute('aria-controls'));
                    const optionTexts = [...list.querySelectorAll('[role=option]')].map(el => el.textContent);
                    host.remove();
                    return {initialValue, optionTexts};
                })`), {initialValue: 'Álgebra', optionTexts: ['Álgebra — 6', 'Física — 4']});

                // Acceptance criteria 2 & 3 on Inscripciones (composite FK materias(cod_mat, cod_dep)).
                await evaluate("document.querySelector('[data-entity=enrolamientos]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Inscripciones'"));
                await evaluate("document.querySelector('[aria-label=\"Agregar fila\"]').click()");
                await until(() => evaluate("return !!document.querySelector('tr.new-row')"));

                // AC2: Combo filters live as the user types, and Enter selects the filtered option.
                await evaluate(`
                    const input = document.querySelector('tr.new-row input[role=combobox][name=legajo]');
                    input.focus();
                    input.value = 'brun';
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                assert.deepEqual(await evaluate(`
                    const input = document.querySelector('tr.new-row input[role=combobox][name=legajo]');
                    const list = document.getElementById(input.getAttribute('aria-controls'));
                    const box = list.getBoundingClientRect();
                    return {
                        expanded: input.getAttribute('aria-expanded'),
                        visible: !list.hidden && box.width > 0 && box.height > 0,
                        options: [...list.querySelectorAll('[role=option]')].map(el => el.textContent),
                    };
                `), {expanded: 'true', visible: true, options: ['Bruno Díaz']});
                await evaluate(`
                    const input = document.querySelector('tr.new-row input[role=combobox][name=legajo]');
                    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
                `);
                assert.equal(await evaluate("return document.querySelector('tr.new-row input[role=combobox][name=legajo]').value"), 'Bruno Díaz');

                // AC3a: Choosing the first part of a composite key (cod_dep) filters the second (cod_mat).
                await evaluate(`
                    const dep = document.querySelector('tr.new-row input[role=combobox][name=cod_dep]');
                    dep.focus();
                    dep.value = 'mat';
                    dep.dispatchEvent(new Event('input', {bubbles: true}));
                    const list = document.getElementById(dep.getAttribute('aria-controls'));
                    list.querySelector('[role=option]').click();
                `);
                assert.equal(await evaluate("return document.querySelector('tr.new-row input[role=combobox][name=cod_dep]').value"), 'Matemática');
                await evaluate("document.querySelector('tr.new-row input[role=combobox][name=cod_mat]').focus()");
                assert.deepEqual(await evaluate(`
                    const mat = document.querySelector('tr.new-row input[role=combobox][name=cod_mat]');
                    const list = document.getElementById(mat.getAttribute('aria-controls'));
                    return [...list.querySelectorAll('[role=option]')].map(el => el.textContent);
                `), ['Cálculo']);

                // AC3b: Clearing parent unlocks all children; picking a child while parent is empty auto-fills the parent.
                await evaluate(`
                    const dep = document.querySelector('tr.new-row input[role=combobox][name=cod_dep]');
                    dep.focus();
                    dep.value = '';
                    dep.dispatchEvent(new Event('input', {bubbles: true}));
                    dep.blur();
                `);
                assert.equal(await evaluate("return document.querySelector('tr.new-row input[role=combobox][name=cod_dep]').value"), '');
                await evaluate(`
                    const mat = document.querySelector('tr.new-row input[role=combobox][name=cod_mat]');
                    mat.focus();
                    mat.value = 'sistemas';
                    mat.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                assert.deepEqual(await evaluate(`
                    const mat = document.querySelector('tr.new-row input[role=combobox][name=cod_mat]');
                    const list = document.getElementById(mat.getAttribute('aria-controls'));
                    return [...list.querySelectorAll('[role=option]')].map(el => el.textContent);
                `), ['Sistemas Operativos']);
                await evaluate(`
                    const mat = document.querySelector('tr.new-row input[role=combobox][name=cod_mat]');
                    const list = document.getElementById(mat.getAttribute('aria-controls'));
                    list.querySelector('[role=option]').click();
                `);
                assert.deepEqual(await evaluate(`return {
                    cod_mat: document.querySelector('tr.new-row input[role=combobox][name=cod_mat]').value,
                    cod_dep: document.querySelector('tr.new-row input[role=combobox][name=cod_dep]').value,
                }`), {cod_mat: 'Sistemas Operativos', cod_dep: 'Computación'});

                // Saving persists the underlying FK keys to PostgreSQL and displays names in the reloaded grid.
                await evaluate(`
                    const row = document.querySelector('tr.new-row');
                    const year = row.querySelector('[name="año"]');
                    year.value = '2026';
                    year.dispatchEvent(new Event('input', {bubbles: true}));
                    const term = row.querySelector('[name=cuatrimestre]');
                    term.value = '1C';
                    term.dispatchEvent(new Event('change', {bubbles: true}));
                    row.querySelector('[aria-label=Guardar]').click();
                `);
                await until(async () => (await pool.query("SELECT count(*)::int AS n FROM ssot.enrolamientos WHERE legajo='E002' AND cod_mat='SO' AND cod_dep='DC'")).rows[0]?.n === 1);
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && !document.querySelector('tr.new-row') && document.querySelectorAll('tbody tr').length === 2"));
                assert.deepEqual(await evaluate(`
                    return [...document.querySelectorAll('tbody tr')].map(row => ({
                        legajo: row.querySelector('input[role=combobox][name=legajo]')?.value,
                        cod_mat: row.querySelector('input[role=combobox][name=cod_mat]')?.value,
                        cod_dep: row.querySelector('input[role=combobox][name=cod_dep]')?.value,
                    }));
                `), [
                    {legajo: 'Ana García', cod_mat: 'Algoritmos', cod_dep: 'Computación'},
                    {legajo: 'Bruno Díaz', cod_mat: 'Sistemas Operativos', cod_dep: 'Computación'},
                ]);

                // Pressing Escape after typing non-matching text reverts to the committed isName without saving.
                await evaluate(`
                    const input = document.querySelector('tbody tr input[role=combobox][name=legajo]');
                    input.focus();
                    input.value = 'no-existe';
                    input.dispatchEvent(new Event('input', {bubbles: true}));
                `);
                assert.equal(await evaluate(`
                    const input = document.querySelector('tbody tr input[role=combobox][name=legajo]');
                    return document.getElementById(input.getAttribute('aria-controls')).textContent;
                `), 'Sin coincidencias');
                await evaluate(`
                    const input = document.querySelector('tbody tr input[role=combobox][name=legajo]');
                    input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
                `);
                assert.equal(await evaluate("return document.querySelector('tbody tr input[role=combobox][name=legajo]').value"), 'Ana García');

                // Switching the parent FK on an existing composite-FK row offers all parents, clears incompatible child, filters child, and saves once child is picked.
                await evaluate(`
                    const dep = document.querySelector('tbody tr input[role=combobox][name=cod_dep]');
                    dep.focus();
                `);
                assert.deepEqual(await evaluate(`
                    const dep = document.querySelector('tbody tr input[role=combobox][name=cod_dep]');
                    return [...document.getElementById(dep.getAttribute('aria-controls')).querySelectorAll('[role=option]')].map(el => el.textContent);
                `), ['Computación', 'Matemática']);
                await evaluate(`
                    const dep = document.querySelector('tbody tr input[role=combobox][name=cod_dep]');
                    const options = [...document.getElementById(dep.getAttribute('aria-controls')).querySelectorAll('[role=option]')];
                    options.find(el => el.textContent === 'Matemática').click();
                `);
                assert.deepEqual(await evaluate(`
                    const row = document.querySelector('tbody tr');
                    return {
                        cod_dep: row.querySelector('input[role=combobox][name=cod_dep]').value,
                        cod_mat: row.querySelector('input[role=combobox][name=cod_mat]').value,
                    };
                `), {cod_dep: 'Matemática', cod_mat: ''});
                await evaluate(`
                    const mat = document.querySelector('tbody tr input[role=combobox][name=cod_mat]');
                    mat.focus();
                `);
                assert.deepEqual(await evaluate(`
                    const mat = document.querySelector('tbody tr input[role=combobox][name=cod_mat]');
                    return [...document.getElementById(mat.getAttribute('aria-controls')).querySelectorAll('[role=option]')].map(el => el.textContent);
                `), ['Cálculo']);
                await evaluate(`
                    const mat = document.querySelector('tbody tr input[role=combobox][name=cod_mat]');
                    document.getElementById(mat.getAttribute('aria-controls')).querySelector('[role=option]').click();
                `);
                await until(async () => (await pool.query("SELECT count(*)::int AS n FROM ssot.enrolamientos WHERE legajo='E001' AND cod_mat='CAL' AND cod_dep='DM'")).rows[0]?.n === 1);

                // Clearing a nullable FK via the "Ninguna" option saves null to PostgreSQL.
                await evaluate("document.querySelector('[data-entity=materias]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Materias'"));
                assert.equal(await evaluate("return document.querySelector('tbody tr input[role=combobox][name=plan]').value"), 'Plan 1');
                await evaluate(`
                    const plan = document.querySelector('tbody tr input[role=combobox][name=plan]');
                    plan.focus();
                    document.getElementById(plan.getAttribute('aria-controls')).querySelector('[data-empty=true]').click();
                `);
                await until(async () => (await pool.query("SELECT plan FROM ssot.materias WHERE cod_mat='ALG' AND cod_dep='DC'")).rows[0]?.plan === null);
                assert.deepEqual(errors, []);
            });
        } finally {
            const closed = new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            await closed;
        }
    });
});

async function loginInBrowser(evaluate, until, username = 'browser', password = 'browser-test-password') {
    await until(() => evaluate("return typeof document.querySelector('#login-form')?.onsubmit === 'function'"));
    await evaluate(`document.querySelector('#login-user').value=${JSON.stringify(username)}; document.querySelector('#identity-form').requestSubmit();`);
    await until(() => evaluate("return !document.querySelector('#login-form').hidden"));
    await evaluate(`document.querySelector('#login-password').value=${JSON.stringify(password)}; document.querySelector('#login-form').requestSubmit();`);
    await until(() => evaluate("return !document.querySelector('#workspace').disabled && !!document.querySelector('table')"));
}

async function pressKey(send, key, {code = key, shift = false, ctrl = false} = {}) {
    const modifiers = (shift ? 8 : 0) | (ctrl ? 2 : 0);
    const keyCodes = {
        ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
        Tab: 9, Enter: 13, Escape: 27, Home: 36, End: 35, PageUp: 33, PageDown: 34,
    };
    const windowsVirtualKeyCode = keyCodes[key] ?? 0;
    await send('Input.dispatchKeyEvent', {type: 'keyDown', key, code, modifiers, windowsVirtualKeyCode});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', key, code, modifiers, windowsVirtualKeyCode});
}

test('URL state preserves and restores entity, filters, sort, page, pin and focused cell across reload and history', {timeout: 90000}, async () => {
    await withTestDatabase(async ({pool}) => {
        await initializeUsers(exampleSystem, pool, {username: 'browser', password: 'browser-test-password'});
        await pool.query("INSERT INTO ssot.planes (plan, descripcion) SELECT i, 'Plan ' || lpad(i::text, 2, '0') FROM generate_series(1, 25) i");
        await pool.query("INSERT INTO ssot.departamentos (cod_dep, departamento) VALUES ('DC', 'Computación'), ('DM', 'Matemática')");
        await pool.query("INSERT INTO ssot.materias (cod_mat, cod_dep, materia, plan, obligatoria) VALUES ('ALG', 'DC', 'Algoritmos', 1, true), ('BDD', 'DC', 'Bases de Datos', 2, true), ('ANA', 'DM', 'Análisis', 1, false)");
        const app = express(), auth = createAuthentication(exampleSystem, pool, 'browser-test-secret-with-at-least-32-bytes');
        const publish = registerEntityEvents(exampleSystem, app, auth);
        registerAuthApi(exampleSystem, app, pool, auth);
        registerEntityApi(exampleSystem, app, pool, auth, publish);
        app.use('/assets', express.static('dist/frontend'));
        app.use(express.static('src/frontend/public'));
        const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        try {
            await withBrowser(async ({send, evaluate, errors}) => {
                await send('Page.bringToFront');
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await send('Page.navigate', {url: baseUrl});
                await loginInBrowser(evaluate, until);

                // Navigate to planes and configure filter, sort desc, page 2, pin and cell focus.
                await evaluate("document.querySelector('[data-entity=planes]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Planes de Estudio'"));
                await evaluate("const input=document.querySelector('.filter-input'); input.value='Plan'; input.dispatchEvent(new Event('input'))");
                await until(() => evaluate("return new URLSearchParams(location.search).get('filter') === 'Plan'"));
                await evaluate("document.querySelector('th[data-column=descripcion] .column-label').click()");
                await until(() => evaluate("return document.querySelector('th[data-column=descripcion]').getAttribute('aria-sort') === 'ascending'"));
                await evaluate("document.querySelector('th[data-column=descripcion] .column-label').click()");
                await until(() => evaluate("return document.querySelector('th[data-column=descripcion]').getAttribute('aria-sort') === 'descending'"));
                await evaluate("document.querySelector('.pagination [aria-label=Siguiente]').click()");
                await until(() => evaluate("return document.querySelector('.pagination > span')?.textContent === '2 / 3'"));
                await evaluate("document.querySelector('th[data-column=descripcion] .column-pin').click()");
                await until(() => evaluate("return document.querySelector('th.pinned-col')?.dataset.column === 'descripcion'"));
                await evaluate(`document.querySelector('tbody tr[data-row-key=\\'{"plan":13}\\'] td[data-column=descripcion]').focus()`);
                await until(() => evaluate("return new URLSearchParams(location.search).get('row') === '{\"plan\":13}' && new URLSearchParams(location.search).get('col') === 'descripcion'"));

                const copiedPlanesUrl = await evaluate('return location.href');
                const planesParams = new URL(copiedPlanesUrl).searchParams;
                assert.equal(planesParams.get('entity'), 'planes');
                assert.equal(planesParams.get('filter'), 'Plan');
                assert.equal(planesParams.get('sort'), 'descripcion');
                assert.equal(planesParams.get('dir'), 'desc');
                assert.equal(planesParams.get('page'), '2');
                assert.equal(planesParams.get('pin'), 'descripcion');
                assert.equal(planesParams.get('row'), '{"plan":13}');
                assert.equal(planesParams.get('col'), 'descripcion');

                // Navigate to departamentos, then press browser Back (popstate) and verify planes state & focus return.
                await evaluate("document.querySelector('[data-entity=departamentos]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Departamentos'"));
                await evaluate('history.back()');
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Planes de Estudio'"));
                await until(() => evaluate("return document.activeElement?.tagName === 'TD' && document.activeElement.dataset.column === 'descripcion' && document.activeElement.closest('tr')?.dataset.rowKey === '{\"plan\":13}'"));
                assert.equal(await evaluate("return document.querySelector('.filter-input').value"), 'Plan');
                assert.equal(await evaluate("return document.querySelector('th[data-column=descripcion]').getAttribute('aria-sort')"), 'descending');
                assert.equal(await evaluate("return document.querySelector('.pagination > span').textContent"), '2 / 3');
                assert.equal(await evaluate("return document.querySelector('th.pinned-col')?.dataset.column"), 'descripcion');

                // Configure materias with column filter (where) and composite PK row focus.
                await evaluate("document.querySelector('[data-entity=materias]').click()");
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.querySelector('.sheet-heading h2')?.textContent === 'Materias'"));
                await evaluate(`document.querySelector('[aria-label^="Filtrar por columnas"]').click();
                    const input=document.querySelector('.column-filters [name=cod_dep]');
                    input.closest('fieldset').previousElementSibling.querySelector('input').click();
                    input.value='DC'; document.querySelector('.column-filters form').requestSubmit();`);
                await until(() => evaluate("return !document.querySelector('.column-filters') && document.querySelectorAll('tbody tr').length === 2"));
                await evaluate("document.querySelector('th[data-column=materia] .column-label').click()");
                await until(() => evaluate("return document.querySelector('th[data-column=materia]').getAttribute('aria-sort') === 'ascending'"));
                await evaluate("document.querySelector('th[data-column=materia] .column-label').click()");
                await until(() => evaluate("return document.querySelector('th[data-column=materia]').getAttribute('aria-sort') === 'descending'"));
                // Same-entity popstate: Back restores ascending sort, Forward restores descending sort.
                await evaluate('history.back()');
                await until(() => evaluate("return document.querySelector('th[data-column=materia]').getAttribute('aria-sort') === 'ascending'"));
                await evaluate('history.forward()');
                await until(() => evaluate("return document.querySelector('th[data-column=materia]').getAttribute('aria-sort') === 'descending'"));

                await evaluate(`document.querySelector('tbody tr[data-row-key=\\'{"cod_dep":"DC","cod_mat":"ALG"}\\'] td[data-column=materia]').focus()`);
                await until(() => evaluate("return new URLSearchParams(location.search).get('row') === '{\"cod_dep\":\"DC\",\"cod_mat\":\"ALG\"}'"));
                const copiedMateriasUrl = await evaluate('return location.href');

                // Reopen copied planes URL in a fresh page (requires fresh login) and verify full restoration.
                await send('Page.navigate', {url: copiedPlanesUrl});
                await loginInBrowser(evaluate, until);
                await until(() => evaluate("return document.querySelector('.sheet-heading h2')?.textContent === 'Planes de Estudio' && document.activeElement?.tagName === 'TD'"));
                assert.equal(await evaluate("return document.querySelector('.filter-input').value"), 'Plan');
                assert.equal(await evaluate("return document.querySelector('th[data-column=descripcion]').getAttribute('aria-sort')"), 'descending');
                assert.equal(await evaluate("return document.querySelector('.pagination > span').textContent"), '2 / 3');
                assert.equal(await evaluate("return document.querySelector('th.pinned-col')?.dataset.column"), 'descripcion');
                assert.deepEqual(await evaluate("return {col: document.activeElement.dataset.column, row: document.activeElement.closest('tr')?.dataset.rowKey, focused: document.activeElement.classList.contains('cell-focused')}"), {
                    col: 'descripcion',
                    row: '{"plan":13}',
                    focused: true,
                });
                // Restored focus is immediately interactive with keyboard navigation (Arrows + PageDown/PageUp).
                await pressKey(send, 'ArrowDown');
                assert.deepEqual(await evaluate("return {col: document.activeElement.dataset.column, row: document.activeElement.closest('tr')?.dataset.rowKey}"), {
                    col: 'descripcion',
                    row: '{"plan":12}',
                });
                await pressKey(send, 'PageDown');
                assert.deepEqual(await evaluate("return {col: document.activeElement.dataset.column, row: document.activeElement.closest('tr')?.dataset.rowKey}"), {
                    col: 'descripcion',
                    row: '{"plan":6}',
                });
                await pressKey(send, 'PageDown');
                await until(() => evaluate("return document.querySelector('.pagination > span')?.textContent === '3 / 3' && document.activeElement?.closest('tr')?.dataset.rowKey === '{\"plan\":5}'"));
                await pressKey(send, 'PageUp');
                await until(() => evaluate("return document.querySelector('.pagination > span')?.textContent === '2 / 3' && document.activeElement?.closest('tr')?.dataset.rowKey === '{\"plan\":6}'"));

                // Reopen copied materias URL (typed where filter + composite PK focus).
                await send('Page.navigate', {url: copiedMateriasUrl});
                await loginInBrowser(evaluate, until);
                await until(() => evaluate("return document.querySelector('.sheet-heading h2')?.textContent === 'Materias' && document.activeElement?.tagName === 'TD'"));
                assert.deepEqual(await evaluate("return [...document.querySelectorAll('tbody tr [name=cod_mat]')].map(i=>i.value)"), ['BDD', 'ALG']);
                assert.equal(await evaluate("return document.querySelector('th[data-column=materia]').getAttribute('aria-sort')"), 'descending');
                assert.deepEqual(await evaluate("return {col: document.activeElement.dataset.column, row: document.activeElement.closest('tr')?.dataset.rowKey}"), {
                    col: 'materia',
                    row: '{"cod_dep":"DC","cod_mat":"ALG"}',
                });
                assert.deepEqual(errors, []);
            });
        } finally {
            const closed = new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            await closed;
        }
    });
});

test('keyboard Arrows, Tab, Shift+Tab, Home, End, Enter and Escape navigate and edit inline', {timeout: 90000}, async () => {
    await withTestDatabase(async ({pool}) => {
        await initializeUsers(exampleSystem, pool, {username: 'browser', password: 'browser-test-password'});
        await pool.query("INSERT INTO ssot.planes (plan, descripcion) VALUES (1, 'Plan 1'), (2, 'Plan 2')");
        await pool.query("INSERT INTO ssot.departamentos (cod_dep, departamento) VALUES ('D1', 'Computación'), ('D2', 'Matemática')");
        await pool.query("INSERT INTO ssot.materias (cod_mat, cod_dep, materia, plan, obligatoria) VALUES ('M1', 'D1', 'Materia 1', 1, true), ('M2', 'D1', 'Materia 2', 2, false), ('M3', 'D2', 'Materia 3', 1, true)");
        const app = express(), auth = createAuthentication(exampleSystem, pool, 'browser-test-secret-with-at-least-32-bytes');
        const publish = registerEntityEvents(exampleSystem, app, auth);
        registerAuthApi(exampleSystem, app, pool, auth);
        registerEntityApi(exampleSystem, app, pool, auth, publish);
        app.use('/assets', express.static('dist/frontend'));
        app.use(express.static('src/frontend/public'));
        const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        try {
            await withBrowser(async ({send, evaluate, errors}) => {
                await send('Page.bringToFront');
                await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 800, deviceScaleFactor: 1, mobile: false});
                await send('Page.navigate', {url: `${baseUrl}/?entity=materias`});
                await loginInBrowser(evaluate, until);
                await until(() => evaluate("return document.querySelector('.sheet-heading h2')?.textContent === 'Materias' && document.querySelectorAll('tbody tr').length === 3"));

                const activeCell = () => evaluate("return {tag: document.activeElement?.tagName, name: document.activeElement?.getAttribute('name'), col: document.activeElement?.closest('td[data-column]')?.dataset.column, row: document.activeElement?.closest('tr')?.dataset.rowKey}");
                const cols = await evaluate("return [...document.querySelectorAll('tbody tr:first-child td[data-column]')].map(td => td.dataset.column)");
                assert.deepEqual(cols, ['cod_mat', 'cod_dep', 'materia', 'plan', 'obligatoria']);

                // Start on row 1 (M1), first column (cod_mat) and navigate with Arrows, End, Home, Tab, Shift+Tab.
                await evaluate(`document.querySelector('tbody tr[data-row-key=\\'{"cod_dep":"D1","cod_mat":"M1"}\\'] td[data-column=cod_mat]').focus()`);
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_mat', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                await pressKey(send, 'ArrowRight');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_dep', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                await pressKey(send, 'ArrowDown');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_dep', row: '{"cod_dep":"D1","cod_mat":"M2"}'});

                await pressKey(send, 'ArrowLeft');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_mat', row: '{"cod_dep":"D1","cod_mat":"M2"}'});

                await pressKey(send, 'ArrowUp');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_mat', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                await pressKey(send, 'End');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                // Tab wraps from last column of row 1 to first column of row 2.
                await pressKey(send, 'Tab');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_mat', row: '{"cod_dep":"D1","cod_mat":"M2"}'});

                // Shift+Tab wraps back to last column of row 1.
                await pressKey(send, 'Tab', {shift: true});
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                await pressKey(send, 'Home');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'cod_mat', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                // Move to materia (col 2), enter inline edit with Enter, test caret ArrowLeft inside text input, cancel with Escape.
                await pressKey(send, 'ArrowRight');
                await pressKey(send, 'ArrowRight');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'INPUT', name: 'materia', col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M1"}'});
                await send('Input.insertText', {text: 'Borrador'});
                await pressKey(send, 'ArrowLeft');
                assert.equal(await evaluate("return document.activeElement?.tagName === 'INPUT' && document.activeElement.selectionStart === 7"), true);
                await pressKey(send, 'Escape');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M1"}'});
                assert.equal(await evaluate(`return document.querySelector('tbody tr[data-row-key=\\'{"cod_dep":"D1","cod_mat":"M1"}\\'] [name=materia]').value`), 'Materia 1');
                assert.equal((await pool.query("SELECT materia FROM ssot.materias WHERE cod_mat='M1' AND cod_dep='D1'")).rows[0]?.materia, 'Materia 1');

                // Enter inline edit, type new value and confirm with Enter -> persists to DB and keeps focus on cell.
                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'INPUT', name: 'materia', col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M1"}'});
                await send('Input.insertText', {text: 'Algoritmos II'});
                await pressKey(send, 'Enter');
                await until(async () => (await pool.query("SELECT materia FROM ssot.materias WHERE cod_mat='M1' AND cod_dep='D1'")).rows[0]?.materia === 'Algoritmos II');
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.activeElement?.tagName === 'TD' && document.activeElement.dataset.column === 'materia'"));
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M1"}'});

                // Move down to row 2 (M2) materia, edit and commit with Tab -> persists and advances focus to next column (plan).
                await pressKey(send, 'ArrowDown');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'materia', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                await pressKey(send, 'Enter');
                await send('Input.insertText', {text: 'Bases II'});
                await pressKey(send, 'Tab');
                await until(async () => (await pool.query("SELECT materia FROM ssot.materias WHERE cod_mat='M2' AND cod_dep='D1'")).rows[0]?.materia === 'Bases II');
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.activeElement?.tagName === 'TD' && document.activeElement.dataset.column === 'plan'"));
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'plan', row: '{"cod_dep":"D1","cod_mat":"M2"}'});

                // Enter on a <select> cell focuses the <select>, native ArrowDown changes its value and persists without hijacking, and Enter exits back to TD.
                await pressKey(send, 'ArrowRight');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'SELECT', name: 'obligatoria', col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                await pressKey(send, 'ArrowDown');
                await until(async () => (await pool.query("SELECT obligatoria FROM ssot.materias WHERE cod_mat='M2' AND cod_dep='D1'")).rows[0]?.obligatoria === true);
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.activeElement?.closest('td[data-column]')?.dataset.column === 'obligatoria'"));
                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'SELECT', name: 'obligatoria', col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'obligatoria', row: '{"cod_dep":"D1","cod_mat":"M2"}'});

                // Keyboard navigation and editing on an FK combobox cell (plan): Escape reverts and exits, Enter selects and saves.
                await pressKey(send, 'ArrowLeft');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'plan', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                await pressKey(send, 'Enter');
                assert.deepEqual(await activeCell(), {tag: 'INPUT', name: 'plan', col: 'plan', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                assert.equal(await evaluate("return document.activeElement?.getAttribute('aria-expanded')"), 'true');
                await send('Input.insertText', {text: 'no-existe'});
                await pressKey(send, 'Escape');
                assert.equal(await evaluate("return document.activeElement?.getAttribute('aria-expanded') === 'false' && document.activeElement?.value === 'Plan 2'"), true);
                await pressKey(send, 'Escape');
                assert.deepEqual(await activeCell(), {tag: 'TD', name: null, col: 'plan', row: '{"cod_dep":"D1","cod_mat":"M2"}'});
                assert.equal(await evaluate(`return document.querySelector('tbody tr[data-row-key=\\'{"cod_dep":"D1","cod_mat":"M2"}\\'] [name=plan]').value`), 'Plan 2');
                await pressKey(send, 'Enter');
                await send('Input.insertText', {text: 'Plan 1'});
                await pressKey(send, 'Enter');
                await until(async () => (await pool.query("SELECT plan FROM ssot.materias WHERE cod_mat='M2' AND cod_dep='D1'")).rows[0]?.plan === 1);
                await until(() => evaluate("return !document.querySelector('#workspace').disabled && document.activeElement?.tagName === 'TD' && document.activeElement.dataset.column === 'plan'"));
                assert.equal(await evaluate(`return document.querySelector('tbody tr[data-row-key=\\'{"cod_dep":"D1","cod_mat":"M2"}\\'] [name=plan]').value`), 'Plan 1');

                assert.deepEqual(errors, []);
            });
        } finally {
            const closed = new Promise(resolve => server.close(resolve));
            server.closeAllConnections();
            await closed;
        }
    });
});
