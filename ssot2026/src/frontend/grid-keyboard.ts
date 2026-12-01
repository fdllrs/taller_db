export type GridPosition = {row: number; col: number};
export type GridBounds = {rows: number; cols: number};
export type NavigationKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Tab' | 'Home' | 'End' | 'PageUp' | 'PageDown';
export type NavigationModifiers = {shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean};
export type NavigationStep =
    | {kind: 'move'; position: GridPosition}
    | {kind: 'page'; delta: -1 | 1; targetRow: 'first' | 'last'; col: number}
    | {kind: 'leave'; direction: -1 | 1}
    | {kind: 'stay'};

export type FocusedCell = {rowKey: string | null; column: string | null};

export type GridKeyboardOptions = {
    tbody: HTMLTableSectionElement;
    onFocusChange: (cell: FocusedCell | null) => void;
    onPageRequest?: (delta: -1 | 1, targetRow: 'first' | 'last', column: string) => void;
};

export type GridKeyboardController = {
    syncCells: (preferred?: FocusedCell | null) => void;
    restoreFocus: (preferred?: FocusedCell | null) => boolean;
    setFocusedRowKey: (rowKey: string) => void;
    currentCell: () => FocusedCell | null;
    hasFocus: () => boolean;
};

type ControlSnapshot = {kind: 'value'; value: string} | {kind: 'checked'; checked: boolean};

const NAVIGATION_KEYS: ReadonlySet<string> = new Set<NavigationKey>([
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Home', 'End', 'PageUp', 'PageDown',
]);

function isNavigationKey(key: string): key is NavigationKey {
    return NAVIGATION_KEYS.has(key);
}

export function computeGridMove(
    current: GridPosition,
    bounds: GridBounds,
    key: NavigationKey,
    modifiers: NavigationModifiers = {},
): NavigationStep {
    if (bounds.rows <= 0 || bounds.cols <= 0) return {kind: 'stay'};
    const row = Math.max(0, Math.min(bounds.rows - 1, current.row));
    const col = Math.max(0, Math.min(bounds.cols - 1, current.col));
    const jumpTable = Boolean(modifiers.ctrlKey || modifiers.metaKey);

    switch (key) {
        case 'ArrowUp':
            return row > 0 ? {kind: 'move', position: {row: row - 1, col}} : {kind: 'stay'};
        case 'ArrowDown':
            return row < bounds.rows - 1 ? {kind: 'move', position: {row: row + 1, col}} : {kind: 'stay'};
        case 'ArrowLeft':
            return col > 0 ? {kind: 'move', position: {row, col: col - 1}} : {kind: 'stay'};
        case 'ArrowRight':
            return col < bounds.cols - 1 ? {kind: 'move', position: {row, col: col + 1}} : {kind: 'stay'};
        case 'Tab':
            if (modifiers.shiftKey) {
                if (col > 0) return {kind: 'move', position: {row, col: col - 1}};
                if (row > 0) return {kind: 'move', position: {row: row - 1, col: bounds.cols - 1}};
                return {kind: 'leave', direction: -1};
            }
            if (col < bounds.cols - 1) return {kind: 'move', position: {row, col: col + 1}};
            if (row < bounds.rows - 1) return {kind: 'move', position: {row: row + 1, col: 0}};
            return {kind: 'leave', direction: 1};
        case 'Home': {
            const target = jumpTable ? {row: 0, col: 0} : {row, col: 0};
            return target.row === row && target.col === col ? {kind: 'stay'} : {kind: 'move', position: target};
        }
        case 'End': {
            const target = jumpTable ? {row: bounds.rows - 1, col: bounds.cols - 1} : {row, col: bounds.cols - 1};
            return target.row === row && target.col === col ? {kind: 'stay'} : {kind: 'move', position: target};
        }
        case 'PageUp':
            return row > 0 ? {kind: 'move', position: {row: 0, col}} : {kind: 'page', delta: -1, targetRow: 'last', col};
        case 'PageDown':
            return row < bounds.rows - 1 ? {kind: 'move', position: {row: bounds.rows - 1, col}} : {kind: 'page', delta: 1, targetRow: 'first', col};
    }
}

function dataCellsOf(row: HTMLTableRowElement): HTMLTableCellElement[] {
    return [...row.cells].filter(cell => cell.dataset['column'] !== undefined);
}

function gridMatrix(tbody: HTMLTableSectionElement): HTMLTableCellElement[][] {
    return [...tbody.rows].map(dataCellsOf).filter(cells => cells.length > 0);
}

function descriptorOf(cell: HTMLTableCellElement): FocusedCell {
    const row = cell.closest('tr');
    return {
        rowKey: row?.dataset['rowKey'] ?? null,
        column: cell.dataset['column'] ?? null,
    };
}

function focusSignature(cell: FocusedCell | null): string {
    return cell ? `${cell.rowKey ?? ''}\0${cell.column ?? ''}` : '';
}

function findCell(tbody: HTMLTableSectionElement, target: FocusedCell | null): HTMLTableCellElement | null {
    if (!target || (target.rowKey === null && target.column === null)) return null;
    if (target.rowKey !== null) {
        const row = [...tbody.rows].find(candidate => candidate.dataset['rowKey'] === target.rowKey);
        if (!row) return null;
        const cells = dataCellsOf(row);
        if (target.column !== null) {
            return cells.find(cell => cell.dataset['column'] === target.column) ?? cells[0] ?? null;
        }
        return cells[0] ?? null;
    }
    const firstRow = [...tbody.rows].find(candidate => candidate.dataset['rowKey'] !== undefined) ?? tbody.rows[0];
    if (!firstRow) return null;
    return dataCellsOf(firstRow).find(cell => cell.dataset['column'] === target.column) ?? null;
}

function editableControl(cell: HTMLTableCellElement): HTMLInputElement | HTMLSelectElement | null {
    return cell.querySelector<HTMLInputElement | HTMLSelectElement>('input:not([type=checkbox]):not(:disabled), select:not(:disabled)')
        ?? cell.querySelector<HTMLInputElement>('input[type=checkbox]:not(:disabled)');
}

function captureSnapshot(control: Element): ControlSnapshot | null {
    if (control instanceof HTMLInputElement) {
        if (control.getAttribute('role') === 'combobox') return null;
        return control.type === 'checkbox'
            ? {kind: 'checked', checked: control.checked}
            : {kind: 'value', value: control.value};
    }
    if (control instanceof HTMLSelectElement) {
        return {kind: 'value', value: control.value};
    }
    return null;
}

function restoreSnapshot(control: Element, snapshot: ControlSnapshot): void {
    if (snapshot.kind === 'checked' && control instanceof HTMLInputElement) {
        control.checked = snapshot.checked;
    } else if (snapshot.kind === 'value' && (control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) {
        control.value = snapshot.value;
    }
}

export function attachGridKeyboard({tbody, onFocusChange, onPageRequest}: GridKeyboardOptions): GridKeyboardController {
    let activeCell: FocusedCell | null = null;
    let lastNotified = '';
    const snapshots = new WeakMap<Element, ControlSnapshot>();

    function notify(cell: FocusedCell | null): void {
        const signature = focusSignature(cell);
        if (signature === lastNotified) return;
        lastNotified = signature;
        onFocusChange(cell);
    }

    function applyClasses(activeTd: HTMLTableCellElement | null): void {
        let firstDataCell: HTMLTableCellElement | null = null;
        for (const row of tbody.rows) {
            for (const cell of dataCellsOf(row)) {
                firstDataCell ??= cell;
                const selected = cell === activeTd;
                cell.classList.toggle('cell-focused', selected);
                cell.setAttribute('aria-selected', String(selected));
                cell.tabIndex = selected ? 0 : -1;
            }
        }
        if (!activeTd && firstDataCell) firstDataCell.tabIndex = 0;
    }

    function focusCellElement(cell: HTMLTableCellElement): void {
        const next = descriptorOf(cell);
        activeCell = next;
        applyClasses(cell);
        notify(next);
        cell.focus();
        cell.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }

    function enterEditMode(cell: HTMLTableCellElement): void {
        const control = editableControl(cell);
        if (!control) return;
        const snapshot = captureSnapshot(control);
        if (snapshot) snapshots.set(control, snapshot);
        control.focus();
        if (control instanceof HTMLInputElement && control.type !== 'checkbox') {
            try { control.select(); } catch { /* Input types without selection ranges keep default focus. */ }
        }
    }

    tbody.addEventListener('focusin', event => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const cell = target.closest<HTMLTableCellElement>('td[data-column]');
        if (!cell || !tbody.contains(cell)) return;
        const next = descriptorOf(cell);
        activeCell = next;
        applyClasses(cell);
        if (target !== cell) {
            const snapshot = captureSnapshot(target);
            if (snapshot) snapshots.set(target, snapshot);
        }
        notify(next);
    });

    tbody.addEventListener('keydown', event => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const cell = target.closest<HTMLTableCellElement>('td[data-column]');
        if (!cell || !tbody.contains(cell)) return;

        const matrix = gridMatrix(tbody);
        const rowIndex = matrix.findIndex(cells => cells.includes(cell));
        if (rowIndex < 0) return;
        const rowCells = matrix[rowIndex]!;
        const colIndex = rowCells.indexOf(cell);
        if (colIndex < 0) return;
        const bounds: GridBounds = {rows: matrix.length, cols: rowCells.length};

        // Navigation mode: cell itself holds focus.
        if (target === cell) {
            if (event.key === 'Enter' || event.key === 'F2') {
                event.preventDefault();
                enterEditMode(cell);
                return;
            }
            if (!isNavigationKey(event.key)) return;
            const step = computeGridMove({row: rowIndex, col: colIndex}, bounds, event.key, {
                shiftKey: event.shiftKey,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
            });
            if (step.kind === 'move') {
                event.preventDefault();
                const destination = matrix[step.position.row]?.[step.position.col];
                if (destination) focusCellElement(destination);
                return;
            }
            if (step.kind === 'page') {
                event.preventDefault();
                const column = cell.dataset['column'];
                if (column) onPageRequest?.(step.delta, step.targetRow, column);
                return;
            }
            if (step.kind === 'stay' && event.key !== 'Tab') {
                event.preventDefault();
            }
            return;
        }

        // Edit mode: inner form control holds focus.
        if (event.key === 'Escape') {
            event.preventDefault();
            const snapshot = snapshots.get(target);
            if (snapshot) restoreSnapshot(target, snapshot);
            focusCellElement(cell);
            return;
        }

        if (event.key === 'Enter') {
            if (target instanceof HTMLButtonElement) return;
            if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
                event.preventDefault();
                focusCellElement(cell);
            }
            return;
        }

        if (event.key === 'Tab') {
            // Preserve internal Tab from a paginated FK search input to its sibling select.
            if (!event.shiftKey && target instanceof HTMLInputElement && target.type !== 'checkbox' && cell.querySelector('select:not(:disabled)')) {
                return;
            }
            const step = computeGridMove({row: rowIndex, col: colIndex}, bounds, 'Tab', {shiftKey: event.shiftKey});
            if (step.kind === 'move') {
                event.preventDefault();
                const destination = matrix[step.position.row]?.[step.position.col];
                if (destination) focusCellElement(destination);
            }
        }
    });

    return {
        syncCells(preferred) {
            if (preferred !== undefined) activeCell = preferred;
            const matched = findCell(tbody, activeCell);
            if (!matched) activeCell = null;
            else activeCell = descriptorOf(matched);
            applyClasses(matched);
        },
        restoreFocus(preferred) {
            const candidate = preferred !== undefined ? preferred : activeCell;
            const matched = findCell(tbody, candidate);
            if (!matched) return false;
            focusCellElement(matched);
            return true;
        },
        setFocusedRowKey(rowKey) {
            if (activeCell) activeCell = {...activeCell, rowKey};
        },
        currentCell: () => activeCell,
        hasFocus: () => document.activeElement instanceof Node && tbody.contains(document.activeElement),
    };
}
