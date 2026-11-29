import assert from 'node:assert/strict';
import test from 'node:test';
import {createNavLink, entityHref, isPlainNavigationClick, setNavLinkActive} from '../dist/frontend/nav-link.js';

function withFakeDom(run) {
    const previousDocument = globalThis.document;
    function makeNode(tagName, namespaceURI = 'http://www.w3.org/1999/xhtml') {
        const attrs = new Map();
        const listeners = new Map();
        const children = [];
        const dataset = new Proxy({}, {
            get(_target, prop) {
                if (typeof prop !== 'string') return undefined;
                const attr = 'data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
                return attrs.get(attr);
            },
            set(_target, prop, value) {
                if (typeof prop !== 'string') return false;
                const attr = 'data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
                attrs.set(attr, String(value));
                return true;
            },
            deleteProperty(_target, prop) {
                if (typeof prop !== 'string') return false;
                const attr = 'data-' + prop.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase());
                attrs.delete(attr);
                return true;
            },
        });
        const node = {
            tagName: tagName.toUpperCase(),
            namespaceURI,
            children,
            dataset,
            textContent: '',
            get className() { return attrs.get('class') ?? ''; },
            set className(value) { attrs.set('class', String(value)); },
            get href() { return attrs.get('href') ?? ''; },
            set href(value) { attrs.set('href', String(value)); },
            get title() { return attrs.get('title') ?? ''; },
            set title(value) { attrs.set('title', String(value)); },
            get target() { return attrs.get('target') ?? ''; },
            set target(value) { attrs.set('target', String(value)); },
            setAttribute(name, value) { attrs.set(name, String(value)); },
            getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
            hasAttribute(name) { return attrs.has(name); },
            removeAttribute(name) { attrs.delete(name); },
            append(...items) { children.push(...items); },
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
        return node;
    }
    globalThis.document = {
        createElement(tag) { return makeNode(tag); },
        createElementNS(ns, tag) { return makeNode(tag, ns); },
    };
    try {
        return run();
    } finally {
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    }
}

test('entityHref builds a relative query URL for an entity screen', () => {
    assert.equal(entityHref('planes'), '?entity=planes');
    assert.equal(entityHref('mi entidad/1'), '?entity=mi+entidad%2F1');
});

test('isPlainNavigationClick returns true only for unmodified primary-button clicks', () => {
    const plain = {button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, defaultPrevented: false};
    assert.equal(isPlainNavigationClick(plain), true);
    assert.equal(isPlainNavigationClick({...plain, ctrlKey: true}), false);
    assert.equal(isPlainNavigationClick({...plain, metaKey: true}), false);
    assert.equal(isPlainNavigationClick({...plain, shiftKey: true}), false);
    assert.equal(isPlainNavigationClick({...plain, altKey: true}), false);
    assert.equal(isPlainNavigationClick({...plain, button: 1}), false);
    assert.equal(isPlainNavigationClick({...plain, button: 2}), false);
    assert.equal(isPlainNavigationClick({...plain, defaultPrevented: true}), false);
});

test('createNavLink renders an anchor with uniform widget markup and intercepts plain left-clicks only', () => {
    withFakeDom(() => {
        const navigated = [];
        const link = createNavLink({
            href: '?entity=planes',
            label: 'Planes de Estudio',
            dataset: {entity: 'planes'},
            onNavigate: event => navigated.push(event),
        });
        assert.equal(link.tagName, 'A');
        assert.equal(link.getAttribute('href'), '?entity=planes');
        assert.equal(link.hasAttribute('data-nav-widget'), true);
        assert.equal(link.className, 'nav-link');
        assert.equal(link.textContent, 'Planes de Estudio');
        assert.equal(link.dataset.entity, 'planes');

        const plainEvent = link.dispatch('click');
        assert.equal(plainEvent.defaultPrevented, true);
        assert.equal(navigated.length, 1);

        for (const init of [
            {ctrlKey: true},
            {metaKey: true},
            {shiftKey: true},
            {altKey: true},
            {button: 1},
            {button: 2},
            {defaultPrevented: true},
        ]) {
            const event = link.dispatch('click', init);
            assert.equal(event.defaultPrevented, Boolean(init.defaultPrevented), JSON.stringify(init));
            assert.equal(navigated.length, 1, `should not call onNavigate for ${JSON.stringify(init)}`);
        }

        link.target = '_blank';
        const blankEvent = link.dispatch('click');
        assert.equal(blankEvent.defaultPrevented, false);
        assert.equal(navigated.length, 1);
    });
});

test('setNavLinkActive and active option manage aria-current uniformly', () => {
    withFakeDom(() => {
        const activeLink = createNavLink({
            href: '?entity=materias',
            label: 'Materias',
            active: true,
            onNavigate: () => {},
        });
        assert.equal(activeLink.getAttribute('aria-current'), 'page');
        setNavLinkActive(activeLink, false);
        assert.equal(activeLink.getAttribute('aria-current'), null);
        setNavLinkActive(activeLink, true);
        assert.equal(activeLink.getAttribute('aria-current'), 'page');

        const inactiveLink = createNavLink({
            href: '?entity=planes',
            label: 'Planes de Estudio',
            onNavigate: () => {},
        });
        assert.equal(inactiveLink.getAttribute('aria-current'), null);
    });
});

test('createNavLink supports icon action rendering while preserving link navigation semantics', () => {
    withFakeDom(() => {
        let count = 0;
        const link = createNavLink({
            href: '?entity=materias',
            label: 'Ir a Materias',
            icon: 'next',
            className: 'primary',
            dataset: {entity: 'materias'},
            onNavigate: () => { count++; },
        });
        assert.equal(link.tagName, 'A');
        assert.equal(link.hasAttribute('data-nav-widget'), true);
        assert.equal(link.className, 'nav-link icon-action primary');
        assert.equal(link.getAttribute('href'), '?entity=materias');
        assert.equal(link.getAttribute('aria-label'), 'Ir a Materias');
        assert.equal(link.title, 'Ir a Materias');
        assert.equal(link.children.length, 2);
        assert.equal(link.children[0].tagName, 'SVG');
        assert.equal(link.children[0].getAttribute('aria-hidden'), 'true');
        assert.equal(link.children[1].tagName, 'SPAN');
        assert.equal(link.children[1].className, 'action-label');
        assert.equal(link.children[1].textContent, 'Ir a Materias');

        const ctrlClick = link.dispatch('click', {ctrlKey: true});
        assert.equal(ctrlClick.defaultPrevented, false);
        assert.equal(count, 0);

        const plainClick = link.dispatch('click');
        assert.equal(plainClick.defaultPrevented, true);
        assert.equal(count, 1);
    });
});

test('disabled nav links suppress clicks without triggering full navigation or callback', () => {
    withFakeDom(() => {
        let count = 0;
        const link = createNavLink({
            href: '?entity=planes',
            label: 'Planes',
            disabled: true,
            onNavigate: () => { count++; },
        });
        assert.equal(link.getAttribute('aria-disabled'), 'true');
        const plain = link.dispatch('click');
        assert.equal(plain.defaultPrevented, true);
        assert.equal(count, 0);
        const ctrl = link.dispatch('click', {ctrlKey: true});
        assert.equal(ctrl.defaultPrevented, true);
        assert.equal(count, 0);
    });
});
