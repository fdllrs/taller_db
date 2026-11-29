import type {EntityResponse} from '../backend/browser-contract.js';
import type {LoadedReferenceSource} from './reference-sources.js';
import {createFkCombobox, type ComboboxOption} from './fk-combobox.js';
import {referenceOptions} from './foreign-keys.js';
import {entityPage} from './entity-query.js';
import {element} from './dom.js';
import type {Value} from './row-editor.js';

type RemoteOption = ComboboxOption & {readonly values: Record<string, Value>};

// Large references use the same query/cache as tables, without treating a page as a complete relation.
export function createReferenceEditors(entity: EntityResponse, sources: readonly LoadedReferenceSource[], initial: Readonly<Record<string, Value>>, active: boolean) {
    const values: Record<string, Value> = {...initial};
    const references = sources.map(source => source.reference);
    const controls = references.map(reference => {
        const source = sources.find(item => item.reference === reference)!;
        const names = Object.keys(reference.fields);
        const labelText = names.map(name => entity.inputs.find(column => column.name === name)!.label).join(' / ');
        const required = names.some(name => !entity.inputs.find(column => column.name === name)!.nullable);
        const field = element('div');
        field.className = 'field';
        const error = element('span');
        error.className = 'field-error';

        const keyOf = (entry: Readonly<Record<string, Value>>) => JSON.stringify(names.map(name => entry[name] ?? null));
        const currentKey = () => names.every(name => values[name] != null) ? keyOf(values) : null;

        let page = 1, revision = 0, loadedOnce = false;
        let searchQuery = '';
        let options: RemoteOption[] = [];
        let resolvedKey: string | null = null;
        let resolvedLabel = '';

        const combobox = createFkCombobox({
            name: names[0]!,
            label: labelText,
            required,
            onOpen: () => {
                if (!loadedOnce || searchQuery !== '') {
                    searchQuery = '';
                    page = 1;
                    void refresh(false);
                }
            },
            onQueryChange: query => {
                searchQuery = query;
                page = 1;
                void refresh(true);
            },
            onSelect: option => {
                const chosen = option ? options.find(item => item.key === option.key) : undefined;
                const selected = chosen?.values ?? {};
                const changed = names.filter(name => values[name] !== (selected[name] ?? null));
                for (const other of references) {
                    if (other !== reference && changed.some(name => Object.hasOwn(other.fields, name))) {
                        for (const name of Object.keys(other.fields)) if (!names.includes(name)) values[name] = null;
                    }
                }
                for (const name of names) values[name] = selected[name] ?? null;
                resolvedKey = chosen ? chosen.key : null;
                resolvedLabel = chosen ? chosen.label : '';
                searchQuery = '';
                page = 1;
                for (const control of controls) void control.refresh(false);
            },
        });

        const label = element('label', labelText);
        label.htmlFor = combobox.input.id;
        field.append(label, combobox.element, error);

        const refresh = async (keepText = false) => {
            const current = ++revision;
            const where = Object.fromEntries(
                Object.entries(reference.fields)
                    .filter(([name]) => values[name] != null
                        && references.some(other => other !== reference
                            && Object.hasOwn(other.fields, name)
                            && Object.keys(other.fields).length < names.length))
                    .map(([name, target]) => [target, values[name]!]),
            );
            try {
                const query = {filter: searchQuery, page, where};
                const result = entityPage(await source.load(query), query);
                if (current !== revision) return;
                loadedOnce = true;
                page = result.page;
                options = referenceOptions(reference, result.rows).map(option => ({
                    key: keyOf(option.values),
                    label: option.label,
                    comboLabel: option.comboLabel,
                    values: option.values,
                }));
                const selectedKey = currentKey();
                const matchedOnPage = selectedKey !== null ? options.find(option => option.key === selectedKey) : undefined;
                if (matchedOnPage) {
                    resolvedKey = selectedKey;
                    resolvedLabel = matchedOnPage.label;
                } else if (selectedKey !== null && resolvedKey !== selectedKey) {
                    const lookupWhere = Object.fromEntries(
                        Object.entries(reference.fields).map(([sourceName, targetName]) => [targetName, values[sourceName]!]),
                    );
                    const found = entityPage(await source.load({where: lookupWhere, page: 1}), {where: lookupWhere, page: 1});
                    if (current !== revision) return;
                    const [matched] = referenceOptions(reference, found.rows);
                    resolvedKey = selectedKey;
                    resolvedLabel = matched?.label ?? names.map(name => String(values[name])).join(' / ');
                } else if (selectedKey === null) {
                    resolvedKey = null;
                    resolvedLabel = '';
                }
                const totalPages = Math.max(1, Math.ceil(result.matched / source.target.browsing.pageSize));
                combobox.setOptions(options, selectedKey, {
                    selectedLabel: resolvedLabel,
                    filterLocally: false,
                    keepText,
                    ...(totalPages > 1 ? {
                        pagination: {
                            page,
                            totalPages,
                            onPrevious: () => { page--; void refresh(true); },
                            onNext: () => { page++; void refresh(true); },
                        },
                    } : {}),
                });
                error.textContent = '';
            } catch (failure) {
                if (current === revision) error.textContent = failure instanceof Error ? failure.message : 'No se pudieron cargar las opciones.';
            }
        };

        return {label: labelText, field, names, error, refresh, read: () => names.map(name => [name, values[name] ?? null] as const)};
    });
    if (active) for (const control of controls) void control.refresh(false);
    return controls;
}
