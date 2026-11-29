import assert from 'node:assert/strict';
import test from 'node:test';
import {
    canonicalRowKey,
    defaultGridUrlState,
    formatGridUrl,
    gridUrlStateToQuery,
    parseCanonicalRowKey,
    parseGridUrlState,
    serializeGridUrlParams,
} from '../dist/frontend/grid-url-state.js';

test('parses empty search into clean defaults and omits defaults when serializing', () => {
    const empty = parseGridUrlState('');
    assert.deepEqual(empty, {
        entity: null,
        filter: '',
        where: {},
        sort: '',
        direction: 'asc',
        page: 1,
        pin: null,
        row: null,
        col: null,
    });
    assert.equal(serializeGridUrlParams(empty).toString(), '');
    assert.equal(formatGridUrl('/admin', defaultGridUrlState('planes')), '/admin?entity=planes');
});

test('round-trips entity, filter, sort, direction, page and pinned column', () => {
    const url = formatGridUrl('/', {
        entity: 'planes',
        filter: 'Plan 1',
        where: {},
        sort: 'descripcion',
        direction: 'desc',
        page: 2,
        pin: 'descripcion',
        row: null,
        col: null,
    });
    assert.equal(url, '/?entity=planes&filter=Plan+1&sort=descripcion&dir=desc&page=2&pin=descripcion');
    const parsed = parseGridUrlState(url.slice(1));
    assert.deepEqual(parsed, {
        entity: 'planes',
        filter: 'Plan 1',
        where: {},
        sort: 'descripcion',
        direction: 'desc',
        page: 2,
        pin: 'descripcion',
        row: null,
        col: null,
    });
});

test('preserves JSON value types in where filters and composite primary keys in row focus', () => {
    assert.equal(
        canonicalRowKey({cod_mat: 'ALG', cod_dep: 'DC'}),
        canonicalRowKey({cod_dep: 'DC', cod_mat: 'ALG'}),
    );
    assert.equal(canonicalRowKey({cod_mat: 'ALG', cod_dep: 'DC'}), '{"cod_dep":"DC","cod_mat":"ALG"}');

    const input = {
        entity: 'enrolamientos',
        filter: '',
        where: {obligatoria: false, nota: 8, materia: null, año: 2026, cod_dep: 'DC'},
        sort: 'nota',
        direction: 'asc',
        page: 1,
        pin: null,
        row: {legajo: 'E001', cod_mat: 'ALG', cod_dep: 'DC', año: 2026, cuatrimestre: '1C'},
        col: 'nota',
    };
    const params = serializeGridUrlParams(input);
    assert.equal(params.get('where'), '{"año":2026,"cod_dep":"DC","materia":null,"nota":8,"obligatoria":false}');
    assert.equal(params.get('row'), '{"año":2026,"cod_dep":"DC","cod_mat":"ALG","cuatrimestre":"1C","legajo":"E001"}');
    assert.equal(params.get('col'), 'nota');

    const parsed = parseGridUrlState('?' + params.toString());
    assert.deepEqual(parsed, {
        entity: 'enrolamientos',
        filter: '',
        where: {año: 2026, cod_dep: 'DC', materia: null, nota: 8, obligatoria: false},
        sort: 'nota',
        direction: 'asc',
        page: 1,
        pin: null,
        row: {año: 2026, cod_dep: 'DC', cod_mat: 'ALG', cuatrimestre: '1C', legajo: 'E001'},
        col: 'nota',
    });
    assert.strictEqual(parsed.where.nota, 8);
    assert.strictEqual(parsed.where.obligatoria, false);
    assert.strictEqual(parsed.where.materia, null);
    assert.strictEqual(parsed.row?.año, 2026);
});

test('tolerates malformed query parameters and converts state to EntityQuery', () => {
    const malformed = parseGridUrlState(
        '?entity=planes&where=%7Bbad&dir=desc&page=0&row=%5B1,2%5D&col=',
    );
    assert.deepEqual(malformed, {
        entity: 'planes',
        filter: '',
        where: {},
        sort: '',
        direction: 'asc',
        page: 1,
        pin: null,
        row: null,
        col: null,
    });

    const nestedAndNullPk = parseGridUrlState(
        '?entity=planes&where=' + encodeURIComponent(JSON.stringify({plan: 1, nested: {x: 1}, list: [1]})) +
        '&row=' + encodeURIComponent(JSON.stringify({plan: null})) +
        '&page=99999999999999&sort=plan&dir=sideways',
    );
    assert.deepEqual(nestedAndNullPk.where, {plan: 1});
    assert.equal(nestedAndNullPk.row, null);
    assert.equal(nestedAndNullPk.page, 1);
    assert.equal(nestedAndNullPk.sort, 'plan');
    assert.equal(nestedAndNullPk.direction, 'asc');

    assert.deepEqual(gridUrlStateToQuery({
        filter: '  algo ',
        where: {cod_dep: 'DC'},
        sort: '',
        direction: 'asc',
        page: 1,
    }), {
        filter: 'algo',
        direction: 'asc',
        page: 1,
        where: {cod_dep: 'DC'},
    });

    assert.deepEqual(gridUrlStateToQuery({
        filter: '',
        where: {},
        sort: 'descripcion',
        direction: 'desc',
        page: 3,
    }), {
        filter: '',
        sort: 'descripcion',
        direction: 'desc',
        page: 3,
        where: {},
    });

    assert.deepEqual(parseCanonicalRowKey('{"cod_dep":"DC","cod_mat":"ALG"}'), {cod_dep: 'DC', cod_mat: 'ALG'});
    assert.equal(parseCanonicalRowKey('not-json'), null);
    assert.equal(parseCanonicalRowKey('{}'), null);
});
