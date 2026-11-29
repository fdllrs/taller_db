import assert from 'node:assert/strict';
import test from 'node:test';
import {filterComboboxOptions, findExactComboboxOption, normalizeSearchText} from '../dist/frontend/fk-combobox.js';

const sampleOptions = [
    {key: 'alg', label: 'Álgebra', comboLabel: 'Álgebra — 6'},
    {key: 'algo', label: 'Algoritmos', comboLabel: 'Algoritmos — 8'},
    {key: 'comp', label: 'Computación', comboLabel: 'Computación'},
    {key: 'mat', label: 'Matemática', comboLabel: 'Matemática'},
];

test('normalizeSearchText folds case, accents and surrounding whitespace', () => {
    assert.equal(normalizeSearchText('  Álgebra  '), 'algebra');
    assert.equal(normalizeSearchText('COMPUTACIÓN'), 'computacion');
    assert.equal(normalizeSearchText('   '), '');
});

test('filterComboboxOptions filters live by isName and inComboBox text without matching hidden keys', () => {
    assert.deepEqual(filterComboboxOptions(sampleOptions, ''), sampleOptions);
    assert.deepEqual(filterComboboxOptions(sampleOptions, '   '), sampleOptions);
    assert.deepEqual(filterComboboxOptions(sampleOptions, 'alg').map(o => o.label), ['Álgebra', 'Algoritmos']);
    assert.deepEqual(filterComboboxOptions(sampleOptions, 'computacion').map(o => o.label), ['Computación']);
    assert.deepEqual(filterComboboxOptions(sampleOptions, 'MAT').map(o => o.label), ['Matemática']);
    // Matches extra inComboBox text present in comboLabel:
    assert.deepEqual(filterComboboxOptions(sampleOptions, '8').map(o => o.label), ['Algoritmos']);
    // Does not match opaque internal key not displayed in label or comboLabel:
    assert.deepEqual(filterComboboxOptions([{key: 'BA_CODE', label: 'Buenos Aires', comboLabel: 'Buenos Aires'}], 'BA_CODE'), []);
    assert.deepEqual(filterComboboxOptions(sampleOptions, 'historia'), []);
});

test('findExactComboboxOption resolves unique exact matches and ignores partial or ambiguous text', () => {
    assert.equal(findExactComboboxOption(sampleOptions, 'computacion')?.key, 'comp');
    assert.equal(findExactComboboxOption(sampleOptions, 'Álgebra — 6')?.key, 'alg');
    assert.equal(findExactComboboxOption(sampleOptions, 'Alg'), null);
    assert.equal(findExactComboboxOption(sampleOptions, ''), null);
    const duplicates = [
        {key: 'ba:sm', label: 'San Martín', comboLabel: 'San Martín'},
        {key: 'mza:sm', label: 'San Martín', comboLabel: 'San Martín'},
    ];
    assert.equal(findExactComboboxOption(duplicates, 'San Martín'), null);
});
