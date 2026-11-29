import type {EntityResponse, EntityRow} from '../backend/browser-contract.js';
import type {Problem} from 'system-definition';
import {createFkCombobox, type FkComboboxHandle} from './fk-combobox.js';
import {createReferenceFields} from './foreign-keys.js';
import type {LoadedReferenceSource} from './reference-sources.js';
import {createReferenceEditors} from './reference-editor.js';
import {element} from './dom.js';
import {messageOf} from './messages.js';
import {createValueField} from './value-field.js';

export type Row = EntityRow;
export type Value = EntityRow[string];
type FieldReader = {label: string; field: HTMLElement; names: string[]; error: HTMLElement; read: () => (readonly [string, Value])[]};
// The existing metadata-driven editor, shared by spreadsheet insertion and editing.
export function createRowEditor(entity: EntityResponse, sources: readonly LoadedReferenceSource[], row?: Row, active = true) {
    const id = crypto.randomUUID();
    const values: Readonly<Record<string, Value>> = row ?? {};
    const remote = sources.some(source => source.target.window.kind === 'page');
    const remoteReaders = remote ? createReferenceEditors(entity, sources, values, active) : [];
    const references = createReferenceFields(remote ? [] : sources, values);
    const controls = new Map<string, FkComboboxHandle>();
    const refreshReferences = () => {
        for (const [name, combobox] of controls) {
            const options = references.editableOptions(name);
            const selectedKey = references.selection(name);
            const selected = selectedKey !== null ? options.find(option => option.key === selectedKey) : undefined;
            const unavailable = !selected && references.group(name)!.fields.some(field => references.value(field) !== null);
            combobox.setOptions(options, selected ? selected.key : null, {unavailable});
        }
    };
    const rendered = new Set<string>();
    const renderedRemote = new Set<FieldReader>();
    const readers = entity.inputs.flatMap<FieldReader>(column => {
        const remoteReader = remoteReaders.find(reader => reader.names.includes(column.name));
        if (remoteReader) {
            const related = remoteReaders.filter(reader => reader.names.includes(column.name) && !renderedRemote.has(reader));
            related.forEach(reader => renderedRemote.add(reader));
            return related;
        }
        const group = references.group(column.name);
        if (group) {
            if (rendered.has(group.name)) return [];
            rendered.add(group.name);
            const columns = group.fields.map(name => entity.inputs.find(input => input.name === name)!);
            const labelText = columns.map(column => column.label).join(' / ');
            const required = !columns.every(column => column.nullable);
            const combobox = createFkCombobox({
                id: `field-${id}-${group.name}`,
                name: group.name,
                label: labelText,
                required,
                onSelect: option => {
                    const chosen = option ? references.editableOptions(group.name).find(candidate => candidate.key === option.key) : undefined;
                    references.change(group.name, chosen?.value ?? null, chosen?.key);
                    refreshReferences();
                },
            });
            controls.set(group.name, combobox);
            const label = element('label', labelText);
            label.htmlFor = combobox.input.id;
            const field = element('div');
            field.className = 'field';
            const error = element('span');
            error.className = 'field-error';
            field.append(label, combobox.element, error);
            return [{label: label.textContent!, field, names: group.fields, error, read: () => group.fields.map(name => [name, references.value(name)] as const)}];
        }
        const editor = createValueField(column, values[column.name], !!row && column.optionalOnUpdate);
        const error = element('span');
        error.className = 'field-error';
        editor.field.append(error);
        return [{label: editor.label, field: editor.field, names: [column.name], error, read: () => {
            const value = editor.read();
            return value === undefined ? [] : [[column.name, value] as const];
        }}];
    });
    refreshReferences();

    const seen = new Set<FieldReader>();
    const cells = entity.columns.flatMap(column => {
        const reader = readers.find(candidate => candidate.names.includes(column.name));
        if (reader) {
            if (seen.has(reader)) return [];
            seen.add(reader);
            return [{name: reader.names[0]!, label: reader.label, field: reader.field}];
        }
        return [{name: column.name, label: column.label, field: element('span', String(values[column.name] ?? ''))}];
    });
    for (const reader of readers) {
        if (!seen.has(reader)) cells.push({name: reader.names[0]!, label: reader.label, field: reader.field});
    }
    let dirty = false;
    for (const reader of readers) {
        reader.field.addEventListener('input', () => { dirty = true; });
        reader.field.addEventListener('change', () => { dirty = true; });
    }
    return {
        dirty: () => dirty,
        saved: () => { dirty = false; },
        cells,
        read: () => Object.fromEntries(readers.flatMap(reader => reader.read())),
        valid: () => readers.every(reader => [...reader.field.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')]
            .every(input => input.disabled || input.reportValidity())),
        problems: (problems: readonly Problem[]) => {
            for (const reader of readers) {
                reader.error.textContent = problems.filter(problem => problem.field !== null && reader.names.includes(problem.field))
                    .map(problem => messageOf(problem, entity.inputs.find(column => column.name === problem.field)?.constraints)).join('; ');
                reader.field.classList.toggle('has-error', !!reader.error.textContent);
            }
        },
    };
}
export type RowEditor = ReturnType<typeof createRowEditor>;
