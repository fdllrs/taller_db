import {element} from './dom.js';

export type ComboboxOption = {
    readonly key: string;
    readonly label: string;
    readonly comboLabel?: string;
};

export type ComboboxPagination = {
    readonly page: number;
    readonly totalPages: number;
    readonly onPrevious: () => void;
    readonly onNext: () => void;
};

export type ComboboxOptionsState = {
    readonly selectedLabel?: string;
    readonly unavailable?: boolean;
    readonly unavailableLabel?: string;
    readonly pagination?: ComboboxPagination;
    readonly filterLocally?: boolean;
    readonly keepText?: boolean;
};

export type FkComboboxConfig = {
    readonly id?: string;
    readonly name: string;
    readonly label: string;
    readonly required: boolean;
    readonly emptyLabel?: string;
    readonly onQueryChange?: (query: string) => void;
    readonly onOpen?: () => void;
    readonly onSelect: (option: ComboboxOption | null) => void;
};

export type FkComboboxHandle = {
    readonly element: HTMLDivElement;
    readonly input: HTMLInputElement;
    readonly listbox: HTMLUListElement;
    readonly setOptions: (
        options: readonly ComboboxOption[],
        selectedKey: string | null,
        state?: ComboboxOptionsState,
    ) => void;
    readonly isOpen: () => boolean;
    readonly close: () => void;
};

export function normalizeSearchText(text: string): string {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function optionDisplayText(option: ComboboxOption): string {
    return option.comboLabel ?? option.label;
}

export function filterComboboxOptions<T extends ComboboxOption>(options: readonly T[], query: string): T[] {
    const needle = normalizeSearchText(query);
    if (!needle) return [...options];
    return options.filter(option =>
        normalizeSearchText(optionDisplayText(option)).includes(needle)
        || normalizeSearchText(option.label).includes(needle));
}

export function findExactComboboxOption<T extends ComboboxOption>(options: readonly T[], text: string): T | null {
    const needle = normalizeSearchText(text);
    if (!needle) return null;
    const matches = options.filter(option =>
        normalizeSearchText(option.label) === needle
        || normalizeSearchText(optionDisplayText(option)) === needle);
    return matches.length === 1 ? matches[0]! : null;
}

type RenderItem = {
    readonly kind: 'empty';
    readonly text: string;
    readonly id: string;
} | {
    readonly kind: 'option';
    readonly option: ComboboxOption;
    readonly text: string;
    readonly id: string;
};

export function createFkCombobox(config: FkComboboxConfig): FkComboboxHandle {
    const baseId = config.id ?? `fk-combo-${crypto.randomUUID()}`;
    const listboxId = `${baseId}-listbox`;
    const emptyText = config.emptyLabel ?? (config.required ? 'Elegí una opción…' : 'Ninguna');

    const wrapper = element('div');
    wrapper.className = 'fk-combobox';

    const input = element('input');
    input.type = 'text';
    input.className = 'fk-combobox-input';
    input.id = baseId;
    input.name = config.name;
    input.required = config.required;
    input.placeholder = emptyText;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listboxId);
    input.setAttribute('aria-label', config.label);

    const listbox = element('ul');
    listbox.className = 'fk-combobox-list';
    listbox.id = listboxId;
    listbox.setAttribute('role', 'listbox');
    listbox.setAttribute('aria-label', config.label);
    listbox.hidden = true;

    wrapper.append(input, listbox);

    let allOptions: readonly ComboboxOption[] = [];
    let committedKey: string | null = null;
    let committedLabel = '';
    let unavailable = false;
    let unavailableLabel = 'Referencia no disponible';
    let filterLocally = true;
    let pagination: ComboboxPagination | undefined;
    let openState = false;
    let typing = false;
    let activeIndex = -1;
    let renderedItems: RenderItem[] = [];

    const setValidity = () => {
        input.setCustomValidity(unavailable ? 'Seleccioná una referencia disponible.' : '');
    };

    const syncInputText = () => {
        if (committedKey !== null) {
            input.value = committedLabel;
        } else if (unavailable) {
            input.value = unavailableLabel;
        } else {
            input.value = '';
        }
        setValidity();
    };

    const positionList = () => {
        if (!openState) return;
        const rect = input.getBoundingClientRect();
        const viewportWidth = window.innerWidth || 1024;
        const viewportHeight = window.innerHeight || 768;
        const minWidth = Math.min(Math.max(rect.width, 180), Math.max(120, viewportWidth - 16));
        const maxWidth = Math.max(minWidth, Math.min(360, viewportWidth - 16));
        const left = Math.max(8, Math.min(rect.left, viewportWidth - minWidth - 8));
        const spaceBelow = viewportHeight - rect.bottom - 8;
        const spaceAbove = rect.top - 8;
        listbox.style.left = `${left}px`;
        listbox.style.minWidth = `${minWidth}px`;
        listbox.style.maxWidth = `${maxWidth}px`;
        if (spaceBelow >= 160 || spaceBelow >= spaceAbove) {
            const top = Math.max(8, Math.min(rect.bottom + 2, viewportHeight - 88));
            listbox.style.top = `${top}px`;
            listbox.style.bottom = '';
            listbox.style.maxHeight = `${Math.max(80, Math.min(240, viewportHeight - top - 8))}px`;
        } else {
            const bottom = Math.max(8, Math.min(viewportHeight - rect.top + 2, viewportHeight - 88));
            listbox.style.top = '';
            listbox.style.bottom = `${bottom}px`;
            listbox.style.maxHeight = `${Math.max(80, Math.min(240, viewportHeight - bottom - 8))}px`;
        }
    };

    const onViewportScroll = (event: Event) => {
        if (event.target instanceof Node && listbox.contains(event.target)) return;
        const rect = input.getBoundingClientRect();
        const viewportHeight = window.innerHeight || 768;
        if (rect.bottom < 0 || rect.top > viewportHeight) {
            close();
            return;
        }
        positionList();
    };

    const updateActiveDescendant = () => {
        const nodes = listbox.querySelectorAll<HTMLLIElement>('li[role="option"]');
        nodes.forEach((node, index) => {
            node.classList.toggle('active', index === activeIndex);
        });
        const current = activeIndex >= 0 ? renderedItems[activeIndex] : undefined;
        if (current) {
            input.setAttribute('aria-activedescendant', current.id);
            const activeNode = nodes[activeIndex];
            if (activeNode && typeof activeNode.scrollIntoView === 'function') {
                activeNode.scrollIntoView({block: 'nearest'});
            }
        } else {
            input.removeAttribute('aria-activedescendant');
        }
    };

    const commit = (option: ComboboxOption | null) => {
        const nextKey = option?.key ?? null;
        const changed = nextKey !== committedKey || unavailable;
        typing = false;
        close();
        if (changed) {
            committedKey = nextKey;
            committedLabel = option?.label ?? '';
            unavailable = false;
            syncInputText();
            config.onSelect(option);
            wrapper.dispatchEvent(new Event('change', {bubbles: true}));
        } else {
            syncInputText();
        }
    };

    const renderList = () => {
        if (!openState) return;
        const query = typing ? input.value : '';
        const visible = filterLocally ? filterComboboxOptions(allOptions, query) : [...allOptions];
        const items: RenderItem[] = [];
        const showEmpty = !config.required && (!typing || normalizeSearchText(emptyText).includes(normalizeSearchText(query)));
        if (showEmpty) {
            items.push({kind: 'empty', text: emptyText, id: `${listboxId}-empty`});
        }
        visible.forEach((option, index) => {
            items.push({kind: 'option', option, text: optionDisplayText(option), id: `${listboxId}-opt-${index}`});
        });
        renderedItems = items;

        if (typing) {
            const firstOption = items.findIndex(item => item.kind === 'option');
            activeIndex = firstOption >= 0 ? firstOption : (items.length > 0 ? 0 : -1);
        } else {
            const selectedIndex = items.findIndex(item =>
                item.kind === 'option' ? item.option.key === committedKey : committedKey === null && !unavailable);
            activeIndex = selectedIndex >= 0 ? selectedIndex : (items.length > 0 ? 0 : -1);
        }

        const fragment = document.createDocumentFragment();
        if (items.length === 0) {
            const emptyMessage = element('li', 'Sin coincidencias');
            emptyMessage.className = 'fk-combobox-empty';
            emptyMessage.setAttribute('role', 'presentation');
            fragment.append(emptyMessage);
        } else {
            items.forEach((item, index) => {
                const li = element('li', item.text);
                li.id = item.id;
                li.className = item.kind === 'empty' ? 'fk-combobox-option fk-combobox-none' : 'fk-combobox-option';
                li.setAttribute('role', 'option');
                if (item.kind === 'empty') {
                    li.dataset['empty'] = 'true';
                    li.setAttribute('aria-selected', String(committedKey === null && !unavailable));
                } else {
                    li.dataset['key'] = item.option.key;
                    li.setAttribute('aria-selected', String(item.option.key === committedKey));
                }
                li.onmousedown = event => { event.preventDefault(); };
                li.onmouseenter = () => { activeIndex = index; updateActiveDescendant(); };
                li.onclick = () => { commit(item.kind === 'empty' ? null : item.option); };
                fragment.append(li);
            });
        }

        if (pagination && pagination.totalPages > 1) {
            const pager = element('li');
            pager.className = 'fk-combobox-pager';
            pager.setAttribute('role', 'presentation');
            const prev = element('button', '◀');
            prev.type = 'button';
            prev.disabled = pagination.page <= 1;
            prev.setAttribute('aria-label', `Opciones anteriores de ${config.label}`);
            prev.onmousedown = event => { event.preventDefault(); };
            prev.onclick = () => { pagination?.onPrevious(); };
            const status = element('span', `${pagination.page} / ${pagination.totalPages}`);
            const next = element('button', '▶');
            next.type = 'button';
            next.disabled = pagination.page >= pagination.totalPages;
            next.setAttribute('aria-label', `Opciones siguientes de ${config.label}`);
            next.onmousedown = event => { event.preventDefault(); };
            next.onclick = () => { pagination?.onNext(); };
            pager.append(prev, status, next);
            fragment.append(pager);
        }

        listbox.replaceChildren(fragment);
        updateActiveDescendant();
        positionList();
    };

    const open = () => {
        if (!openState) {
            openState = true;
            listbox.hidden = false;
            input.setAttribute('aria-expanded', 'true');
            window.addEventListener('scroll', onViewportScroll, true);
            window.addEventListener('resize', positionList);
            config.onOpen?.();
        }
        renderList();
    };

    const close = () => {
        if (!openState) return;
        openState = false;
        activeIndex = -1;
        renderedItems = [];
        listbox.hidden = true;
        listbox.replaceChildren();
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
        window.removeEventListener('scroll', onViewportScroll, true);
        window.removeEventListener('resize', positionList);
    };

    input.addEventListener('change', event => {
        event.stopPropagation();
    });

    input.addEventListener('focus', () => {
        open();
    });

    input.addEventListener('click', () => {
        if (!openState) open();
    });

    input.addEventListener('input', event => {
        event.stopPropagation();
        typing = true;
        if (!openState) open();
        else if (filterLocally) renderList();
        config.onQueryChange?.(input.value);
    });

    input.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!openState) {
                open();
                return;
            }
            event.stopPropagation();
            if (renderedItems.length > 0) {
                activeIndex = (activeIndex + 1) % renderedItems.length;
                updateActiveDescendant();
            }
            return;
        }
        if (event.key === 'ArrowUp' && openState) {
            event.preventDefault();
            event.stopPropagation();
            if (renderedItems.length > 0) {
                activeIndex = activeIndex <= 0 ? renderedItems.length - 1 : activeIndex - 1;
                updateActiveDescendant();
            }
            return;
        }
        if (event.key === 'Enter' && openState) {
            event.preventDefault();
            event.stopPropagation();
            if (typing && input.value.trim() === '') {
                commit(null);
                return;
            }
            const current = activeIndex >= 0 ? renderedItems[activeIndex] : undefined;
            if (current) {
                commit(current.kind === 'empty' ? null : current.option);
            } else {
                typing = false;
                syncInputText();
                close();
            }
            return;
        }
        if (event.key === 'Escape' && (openState || typing)) {
            event.preventDefault();
            const wasOpen = openState;
            typing = false;
            syncInputText();
            close();
            if (wasOpen) event.stopPropagation();
        }
    });

    input.addEventListener('blur', () => {
        if (typing) {
            const raw = input.value.trim();
            if (raw === '') {
                if (committedKey !== null || unavailable) commit(null);
                else {
                    typing = false;
                    syncInputText();
                    close();
                }
                return;
            }
            const exact = findExactComboboxOption(allOptions, raw);
            if (exact) {
                commit(exact);
                return;
            }
            typing = false;
            syncInputText();
            close();
            return;
        }
        close();
    });

    const setOptions: FkComboboxHandle['setOptions'] = (options, selectedKey, state) => {
        allOptions = options;
        committedKey = selectedKey;
        const selected = selectedKey !== null ? options.find(option => option.key === selectedKey) : undefined;
        committedLabel = selected?.label ?? state?.selectedLabel ?? '';
        unavailable = state?.unavailable ?? false;
        unavailableLabel = state?.unavailableLabel ?? 'Referencia no disponible';
        filterLocally = state?.filterLocally ?? true;
        pagination = state?.pagination;
        input.title = options.length ? '' : 'No hay opciones compatibles con la selección actual.';
        if (!(state?.keepText && typing)) {
            syncInputText();
        } else {
            setValidity();
        }
        if (openState) renderList();
    };

    return {
        element: wrapper,
        input,
        listbox,
        setOptions,
        isOpen: () => openState,
        close,
    };
}
