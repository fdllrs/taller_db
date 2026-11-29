import type {EntityKey, EntityName, EntityQuery, EntityRow, FieldValue} from '../backend/browser-contract.js';

export type GridUrlState = {
    entity: EntityName | null;
    filter: string;
    where: Readonly<Partial<EntityRow>>;
    sort: string;
    direction: 'asc' | 'desc';
    page: number;
    pin: string | null;
    row: EntityKey | null;
    col: string | null;
};

const MAX_PAGE = 2147483647;

function compareCodePoints(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const proto: unknown = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isKeyScalar(value: unknown): value is NonNullable<FieldValue> {
    return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

function isFieldValue(value: unknown): value is FieldValue {
    return value === null || isKeyScalar(value);
}

function sortedEntries<T>(record: Readonly<Record<string, T | undefined>>): [string, T][] {
    return Object.entries(record)
        .filter((entry): entry is [string, T] => entry[1] !== undefined)
        .sort(([left], [right]) => compareCodePoints(left, right));
}

export function canonicalRowKey(key: EntityKey): string {
    return JSON.stringify(Object.fromEntries(sortedEntries(key)));
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
    if (!raw) return null;
    try {
        const parsed: unknown = JSON.parse(raw);
        return isPlainRecord(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function parseWhere(raw: string | null): Readonly<Partial<EntityRow>> {
    const parsed = parseJsonObject(raw);
    if (!parsed) return {};
    const entries: [string, FieldValue][] = [];
    for (const [key, value] of sortedEntries(parsed)) {
        if (key && key !== '__proto__' && isFieldValue(value)) entries.push([key, value]);
    }
    return Object.fromEntries(entries);
}

export function parseCanonicalRowKey(raw: string | null): EntityKey | null {
    const parsed = parseJsonObject(raw);
    if (!parsed) return null;
    const entries = sortedEntries(parsed);
    if (entries.length === 0) return null;
    const result: [string, NonNullable<FieldValue>][] = [];
    for (const [key, value] of entries) {
        if (!key || key === '__proto__' || !isKeyScalar(value)) return null;
        result.push([key, value]);
    }
    return Object.fromEntries(result);
}

export function gridUrlStateToQuery(
    state: Pick<GridUrlState, 'filter' | 'where' | 'sort' | 'direction' | 'page'>,
): EntityQuery {
    return {
        filter: state.filter.trim(),
        ...(state.sort ? {sort: state.sort} : {}),
        direction: state.direction,
        page: state.page,
        where: state.where,
    };
}

export function defaultGridUrlState(entity: EntityName | null = null): GridUrlState {
    return {
        entity,
        filter: '',
        where: {},
        sort: '',
        direction: 'asc',
        page: 1,
        pin: null,
        row: null,
        col: null,
    };
}

export function parseGridUrlState(search: string): GridUrlState {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const entity = params.get('entity')?.trim() || null;
    const filter = params.get('filter')?.trim() ?? '';
    const where = parseWhere(params.get('where'));
    const sort = params.get('sort')?.trim() ?? '';
    const rawDir = params.get('dir');
    const direction: 'asc' | 'desc' = sort && rawDir === 'desc' ? 'desc' : 'asc';
    const rawPage = params.get('page');
    const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
    const page = Number.isSafeInteger(parsedPage) && parsedPage >= 1 && parsedPage <= MAX_PAGE ? parsedPage : 1;
    const pin = params.get('pin')?.trim() || null;
    const row = parseCanonicalRowKey(params.get('row'));
    const col = params.get('col')?.trim() || null;
    return {
        entity,
        filter,
        where,
        sort,
        direction,
        page,
        pin,
        row,
        col,
    };
}

export function serializeGridUrlParams(state: GridUrlState): URLSearchParams {
    const params = new URLSearchParams();
    if (state.entity) params.set('entity', state.entity);
    const filter = state.filter.trim();
    if (filter) params.set('filter', filter);
    const whereEntries = sortedEntries(state.where).filter(([, value]) => isFieldValue(value));
    if (whereEntries.length) params.set('where', JSON.stringify(Object.fromEntries(whereEntries)));
    if (state.sort) {
        params.set('sort', state.sort);
        params.set('dir', state.direction);
    }
    if (Number.isSafeInteger(state.page) && state.page > 1 && state.page <= MAX_PAGE) {
        params.set('page', String(state.page));
    }
    if (state.pin) params.set('pin', state.pin);
    if (state.row) {
        const serializedRow = canonicalRowKey(state.row);
        if (serializedRow !== '{}') params.set('row', serializedRow);
    }
    if (state.col) params.set('col', state.col);
    return params;
}

export function formatGridUrl(pathname: string, state: GridUrlState): string {
    const query = serializeGridUrlParams(state).toString();
    return query ? `${pathname}?${query}` : pathname;
}
