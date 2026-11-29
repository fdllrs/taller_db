import type {EntityNamesResponse} from '../backend/browser-contract.js';
import {createNavLink, entityHref, setNavLinkActive} from './nav-link.js';
import {observeSheetLayout} from './sheet-layout.js';

export function createTableNavigation(
    select: (name: string) => void,
    hrefFor: (name: string) => string = entityHref,
) {
    const toggle = document.querySelector<HTMLButtonElement>('#open-tables')!;
    const panel = document.querySelector<HTMLDialogElement>('#tables-panel')!;
    const search = document.querySelector<HTMLInputElement>('#table-search')!;
    const list = document.querySelector<HTMLElement>('#table-list')!;
    const layout = observeSheetLayout(panel, toggle);
    toggle.onclick = () => { panel.showModal(); toggle.setAttribute('aria-expanded', 'true'); };
    document.querySelector<HTMLButtonElement>('#close-tables')!.onclick = () => panel.close();
    panel.addEventListener('close', () => toggle.setAttribute('aria-expanded', 'false'));
    search.oninput = () => {
        const filter = search.value.trim().toLocaleLowerCase();
        for (const item of list.children) {
            (item as HTMLElement).hidden = !item.textContent!.toLocaleLowerCase().includes(filter);
        }
        layout();
    };
    return {
        catalog(entries: EntityNamesResponse) {
            toggle.hidden = entries.length === 0;
            search.value = '';
            panel.close();
            list.replaceChildren(...entries.map(({name, label}) => createNavLink({
                href: hrefFor(name),
                label,
                dataset: {entity: name},
                onNavigate: () => select(name),
            })));
            layout();
        },
        activate(name: string) {
            for (const item of list.children) {
                const link = item as HTMLAnchorElement;
                setNavLinkActive(link, link.dataset['entity'] === name);
            }
            if (panel.matches(':modal')) panel.close();
            layout();
        },
    };
}
