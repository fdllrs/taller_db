import assert from 'node:assert/strict';
import test from 'node:test';
import {computeGridMove} from '../dist/frontend/grid-keyboard.js';

test('arrow keys move across cells and clamp at grid boundaries', () => {
    const bounds = {rows: 3, cols: 4};
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'ArrowUp'), {kind: 'move', position: {row: 0, col: 2}});
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'ArrowDown'), {kind: 'move', position: {row: 2, col: 2}});
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'ArrowLeft'), {kind: 'move', position: {row: 1, col: 1}});
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'ArrowRight'), {kind: 'move', position: {row: 1, col: 3}});

    assert.deepEqual(computeGridMove({row: 0, col: 0}, bounds, 'ArrowUp'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 0, col: 0}, bounds, 'ArrowLeft'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 2, col: 3}, bounds, 'ArrowDown'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 2, col: 3}, bounds, 'ArrowRight'), {kind: 'stay'});

    assert.deepEqual(computeGridMove({row: 0, col: 0}, {rows: 0, cols: 4}, 'ArrowDown'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 0, col: 0}, {rows: 3, cols: 0}, 'ArrowRight'), {kind: 'stay'});
});

test('Tab and Shift+Tab advance horizontally, wrap across rows and leave at grid edges', () => {
    const bounds = {rows: 2, cols: 3};
    assert.deepEqual(computeGridMove({row: 0, col: 0}, bounds, 'Tab'), {kind: 'move', position: {row: 0, col: 1}});
    assert.deepEqual(computeGridMove({row: 0, col: 2}, bounds, 'Tab'), {kind: 'move', position: {row: 1, col: 0}});
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'Tab'), {kind: 'leave', direction: 1});

    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'Tab', {shiftKey: true}), {kind: 'move', position: {row: 1, col: 1}});
    assert.deepEqual(computeGridMove({row: 1, col: 0}, bounds, 'Tab', {shiftKey: true}), {kind: 'move', position: {row: 0, col: 2}});
    assert.deepEqual(computeGridMove({row: 0, col: 0}, bounds, 'Tab', {shiftKey: true}), {kind: 'leave', direction: -1});
});

test('Home, End, PageUp and PageDown follow spreadsheet navigation semantics', () => {
    const bounds = {rows: 5, cols: 4};
    assert.deepEqual(computeGridMove({row: 2, col: 2}, bounds, 'Home'), {kind: 'move', position: {row: 2, col: 0}});
    assert.deepEqual(computeGridMove({row: 2, col: 0}, bounds, 'Home'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 2, col: 2}, bounds, 'Home', {ctrlKey: true}), {kind: 'move', position: {row: 0, col: 0}});
    assert.deepEqual(computeGridMove({row: 0, col: 0}, bounds, 'Home', {metaKey: true}), {kind: 'stay'});

    assert.deepEqual(computeGridMove({row: 2, col: 1}, bounds, 'End'), {kind: 'move', position: {row: 2, col: 3}});
    assert.deepEqual(computeGridMove({row: 2, col: 3}, bounds, 'End'), {kind: 'stay'});
    assert.deepEqual(computeGridMove({row: 2, col: 1}, bounds, 'End', {ctrlKey: true}), {kind: 'move', position: {row: 4, col: 3}});
    assert.deepEqual(computeGridMove({row: 4, col: 3}, bounds, 'End', {metaKey: true}), {kind: 'stay'});

    assert.deepEqual(computeGridMove({row: 3, col: 2}, bounds, 'PageUp'), {kind: 'move', position: {row: 0, col: 2}});
    assert.deepEqual(computeGridMove({row: 0, col: 2}, bounds, 'PageUp'), {kind: 'page', delta: -1, targetRow: 'last', col: 2});
    assert.deepEqual(computeGridMove({row: 1, col: 2}, bounds, 'PageDown'), {kind: 'move', position: {row: 4, col: 2}});
    assert.deepEqual(computeGridMove({row: 4, col: 2}, bounds, 'PageDown'), {kind: 'page', delta: 1, targetRow: 'first', col: 2});
});
