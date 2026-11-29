import {createActionIcon, type ActionIcon} from './action-button.js';
import {element} from './dom.js';

export type NavLinkClickEvent = Pick<
    MouseEvent,
    'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
>;

export type NavLinkOptions = {
    href: string;
    label: string;
    onNavigate: (event: MouseEvent) => void;
    active?: boolean;
    icon?: ActionIcon;
    className?: string;
    ariaLabel?: string;
    title?: string;
    dataset?: Readonly<Record<string, string>>;
    disabled?: boolean;
};

export function entityHref(entity: string): string {
    return `?${new URLSearchParams({entity}).toString()}`;
}

export function isPlainNavigationClick(event: NavLinkClickEvent): boolean {
    return !event.defaultPrevented
        && event.button === 0
        && !event.ctrlKey
        && !event.metaKey
        && !event.shiftKey
        && !event.altKey;
}

export function setNavLinkActive(link: HTMLAnchorElement, active: boolean): void {
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
}

export function createNavLink(options: NavLinkOptions): HTMLAnchorElement {
    const link = element('a');
    link.setAttribute('href', options.href);
    link.dataset['navWidget'] = '';
    const classes = ['nav-link'];
    if (options.icon !== undefined) classes.push('icon-action');
    if (options.className) classes.push(options.className);
    link.className = classes.join(' ');
    if (options.icon !== undefined) {
        const text = element('span', options.label);
        text.className = 'action-label';
        link.append(createActionIcon(options.icon), text);
        const accessibleLabel = options.ariaLabel ?? options.label;
        link.setAttribute('aria-label', accessibleLabel);
        link.title = options.title ?? accessibleLabel;
    } else {
        link.textContent = options.label;
        if (options.ariaLabel !== undefined) link.setAttribute('aria-label', options.ariaLabel);
        if (options.title !== undefined) link.title = options.title;
    }
    if (options.dataset) {
        for (const [key, value] of Object.entries(options.dataset)) {
            link.dataset[key] = value;
        }
    }
    setNavLinkActive(link, options.active ?? false);
    if (options.disabled) link.setAttribute('aria-disabled', 'true');
    link.addEventListener('click', event => {
        if (link.getAttribute('aria-disabled') === 'true') {
            event.preventDefault();
            return;
        }
        if (!isPlainNavigationClick(event)) return;
        if (link.target !== '' && link.target !== '_self') return;
        event.preventDefault();
        options.onNavigate(event);
    });
    return link;
}
