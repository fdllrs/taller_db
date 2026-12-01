export type NavClickEvent = Pick<
    MouseEvent,
    'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
>;

export type NavWidgetOptions = {
    readonly href: string;
    readonly label: string;
    readonly onNavigate: (href: string, event: MouseEvent) => void;
    readonly content?: readonly (string | Node)[];
    readonly active?: boolean;
    readonly className?: string;
    readonly ariaLabel?: string;
    readonly title?: string;
    readonly dataset?: Readonly<Record<string, string>>;
    readonly disabled?: boolean;
};

export function isPlainNavigationClick(event: NavClickEvent): boolean {
    return !event.defaultPrevented
        && event.button === 0
        && !event.ctrlKey
        && !event.metaKey
        && !event.shiftKey
        && !event.altKey;
}

export function setNavWidgetActive(link: HTMLAnchorElement, active: boolean): void {
    link.classList.toggle('on', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
}

export function createNavWidget(options: NavWidgetOptions): HTMLAnchorElement {
    const link = document.createElement('a');
    link.setAttribute('href', options.href);
    link.dataset['navWidget'] = '';
    const classes = ['nav-widget'];
    if (options.className) classes.push(options.className);
    link.className = classes.join(' ');
    if (options.content !== undefined) {
        link.append(...options.content);
    } else {
        link.textContent = options.label;
    }
    if (options.ariaLabel !== undefined) link.setAttribute('aria-label', options.ariaLabel);
    if (options.title !== undefined) link.title = options.title;
    if (options.dataset) {
        for (const [key, value] of Object.entries(options.dataset)) {
            link.dataset[key] = value;
        }
    }
    setNavWidgetActive(link, options.active ?? false);
    if (options.disabled) link.setAttribute('aria-disabled', 'true');
    link.addEventListener('click', event => {
        if (link.getAttribute('aria-disabled') === 'true') {
            event.preventDefault();
            return;
        }
        if (!isPlainNavigationClick(event)) return;
        if (link.target !== '' && link.target !== '_self') return;
        event.preventDefault();
        options.onNavigate(options.href, event);
    });
    return link;
}
