import assert from 'node:assert/strict';
import test from 'node:test';
import {sqlTypes} from 'system-definition';
import {
    fechaBehaviour,
    horaBloqueBehaviour,
    padelFromSql,
    padelSqlMapping,
} from '../dist/types.js';

test('fecha accepts valid calendar dates and rejects invalid ones', () => {
    for (const valid of ['2026-11-25', '2024-02-29', '2000-02-29', '2026-01-01', '2026-12-31']) {
        assert.equal(fechaBehaviour.check(valid), true, valid);
        assert.deepEqual(fechaBehaviour.deserialize(valid), {ok: true, value: valid}, valid);
        assert.equal(fechaBehaviour.serialize(valid), valid, valid);
    }

    for (const invalid of [
        '2026-02-29',
        '1900-02-29',
        '2026-02-30',
        '2026-04-31',
        '2026-13-01',
        '2026-00-10',
        '2026-01-00',
        '0000-01-01',
        '2026-1-5',
        '25/11/2026',
        '2026-11-25T00:00:00Z',
        '',
    ]) {
        assert.equal(fechaBehaviour.check(invalid), false, invalid);
        assert.equal(fechaBehaviour.deserialize(invalid).ok, false, invalid);
    }

    assert.equal(fechaBehaviour.check(null), false);
    assert.equal(fechaBehaviour.check(20261125), false);
});

test('hora_bloque accepts 00:00..24:00 on :00 or :30 and rejects other values', () => {
    for (const valid of ['00:00', '00:30', '08:00', '19:30', '23:30', '24:00']) {
        assert.equal(horaBloqueBehaviour.check(valid), true, valid);
        assert.deepEqual(horaBloqueBehaviour.deserialize(valid), {ok: true, value: valid}, valid);
        assert.equal(horaBloqueBehaviour.serialize(valid), valid, valid);
    }

    for (const invalid of [
        '19:15',
        '19:45',
        '24:30',
        '25:00',
        '9:00',
        '19:30:00',
        '-01:00',
        '',
    ]) {
        assert.equal(horaBloqueBehaviour.check(invalid), false, invalid);
        assert.equal(horaBloqueBehaviour.deserialize(invalid).ok, false, invalid);
    }

    assert.equal(horaBloqueBehaviour.check(null), false);
    assert.equal(horaBloqueBehaviour.check(1930), false);
});

test('padelFromSql normalizes PostgreSQL HH:MM:00 time output without hiding corrupt values', () => {
    assert.equal(padelFromSql.hora_bloque('00:00:00'), '00:00');
    assert.equal(padelFromSql.hora_bloque('19:30:00'), '19:30');
    assert.equal(padelFromSql.hora_bloque('24:00:00'), '24:00');
    assert.equal(padelFromSql.hora_bloque('19:30'), '19:30');
    assert.equal(padelFromSql.hora_bloque('19:30:15'), '19:30:15');
    assert.equal(horaBloqueBehaviour.check(padelFromSql.hora_bloque('19:15:00')), false);
});

test('padelSqlMapping maps fecha to date and hora_bloque to time', () => {
    assert.equal(padelSqlMapping.fecha, sqlTypes.date);
    assert.equal(padelSqlMapping.hora_bloque, sqlTypes.time);
});
