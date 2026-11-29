import type {Pool} from 'pg';
import {loadModule, parseSync} from 'libpg-query';
import type {
    A_Expr,
    BoolExpr,
    ColumnRef,
    CommonTableExpr,
    CreateTrigStmt,
    DeleteStmt,
    InsertStmt,
    JoinExpr,
    MergeStmt,
    Node,
    RangeFunction,
    RangeSubselect,
    RangeVar,
    RawStmt,
    ResTarget,
    SelectStmt,
    UpdateStmt,
    WithClause,
} from '@pgsql/types';
import {completeSystemEntity, systemSchema, type AppSystem} from './app-system.js';
import {
    directivesForImplicitJoinNode,
    directivesForJoin,
    directivesForRange,
    locateJoinSpan,
    scanSql,
    type JoinDirectives,
    type ScannedSql,
} from './sql-directives.js';

await loadModule();

export type SqlCatalogTable = {
    readonly pk: readonly string[];
    readonly uniques: readonly (readonly string[])[];
    readonly columns?: readonly string[];
};

export type SqlCatalog = Readonly<Record<string, Readonly<Record<string, SqlCatalogTable>>>>;

export type SqlValidationError = {
    readonly rule: string;
    readonly message: string;
};

export type SqlValidationResult =
    | {readonly valid: true; readonly resultPk: readonly string[]}
    | {readonly valid: false; readonly errors: readonly SqlValidationError[]};

export type ValidateSqlOptions = {
    readonly defaultSchema?: string;
};

type KeyCol = {
    readonly qualifier: string | null;
    readonly column: string;
};

type RelationScope = {
    readonly alias: string;
    readonly schema: string | null;
    readonly table: string | null;
    readonly hasExplicitAlias: boolean;
    readonly knownColumns: ReadonlySet<string>;
    readonly hasFullColumns: boolean;
};

type JoinSource = {
    readonly label: string;
    readonly pk: readonly KeyCol[] | null;
    readonly candidateKeys: readonly (readonly KeyCol[])[];
    readonly relations: readonly RelationScope[];
    readonly usingColumns: ReadonlySet<string>;
    readonly usingAliases: ReadonlyMap<string, ReadonlySet<string>>;
    readonly equivalences: readonly (readonly KeyCol[])[];
};

type DerivedRelation = {
    readonly pk: readonly string[] | null;
    readonly uniques: readonly (readonly string[])[];
    readonly columns: readonly string[] | null;
};

type CteScope = ReadonlyMap<string, DerivedRelation>;

type ParsedColRef =
    | {readonly kind: 'unqualified'; readonly column: string}
    | {readonly kind: 'qualified'; readonly qualifier: string; readonly column: string}
    | {readonly kind: 'schemaQualified'; readonly schema: string; readonly table: string; readonly column: string};

type ValidationContext = {
    readonly catalog: SqlCatalog;
    readonly defaultSchema: string | undefined;
    readonly scanned: ScannedSql;
    readonly errors: SqlValidationError[];
};

const SET_RETURNING_OR_AGG_FUNCTIONS = new Set([
    'count',
    'sum',
    'avg',
    'min',
    'max',
    'array_agg',
    'json_agg',
    'jsonb_agg',
    'json_object_agg',
    'jsonb_object_agg',
    'string_agg',
    'bool_and',
    'bool_or',
    'every',
    'unnest',
    'generate_series',
    'generate_subscripts',
    'json_array_elements',
    'jsonb_array_elements',
    'json_array_elements_text',
    'jsonb_array_elements_text',
    'json_each',
    'jsonb_each',
    'json_each_text',
    'jsonb_each_text',
    'json_object_keys',
    'jsonb_object_keys',
    'regexp_matches',
    'regexp_split_to_table',
]);

export function catalogFromSystem(system: AppSystem): SqlCatalog {
    const schema = systemSchema(system);
    const tables: Record<string, SqlCatalogTable> = {};
    for (const definition of Object.values(system.entities)) {
        const entity = completeSystemEntity(system.context, definition);
        const uniques: string[][] = [];
        for (const columns of Object.values(entity.uks)) {
            if (columns.length > 0 && columns.every(col => entity.fields[col]?.nullable === false)) {
                uniques.push([...columns]);
            }
        }
        tables[entity.name] = {
            pk: [...entity.pk],
            uniques,
            columns: Object.keys(entity.fields),
        };
    }
    return {[schema]: tables};
}

function formatKeyCol(col: KeyCol): string {
    return col.qualifier === null ? col.column : `${col.qualifier}.${col.column}`;
}

function sameKeyCol(a: KeyCol, b: KeyCol): boolean {
    return a.qualifier === b.qualifier && a.column === b.column;
}

function addUniqueKeyCol(list: KeyCol[], col: KeyCol): void {
    if (!list.some(existing => sameKeyCol(existing, col))) list.push(col);
}

function mergeKeyCols(first: readonly KeyCol[], second: readonly KeyCol[]): readonly KeyCol[] {
    const merged: KeyCol[] = [];
    for (const col of first) addUniqueKeyCol(merged, col);
    for (const col of second) addUniqueKeyCol(merged, col);
    return merged;
}

function mergeEquivalences(
    existing: readonly (readonly KeyCol[])[],
    pairs: readonly (readonly [KeyCol, KeyCol])[],
): readonly (readonly KeyCol[])[] {
    const groups: KeyCol[][] = existing.map(group => [...group]);
    for (const [a, b] of pairs) {
        if (sameKeyCol(a, b)) continue;
        const idxA = groups.findIndex(group => group.some(c => sameKeyCol(c, a)));
        const idxB = groups.findIndex(group => group.some(c => sameKeyCol(c, b)));
        if (idxA === -1 && idxB === -1) {
            groups.push([a, b]);
        } else if (idxA !== -1 && idxB === -1) {
            addUniqueKeyCol(groups[idxA]!, b);
        } else if (idxA === -1 && idxB !== -1) {
            addUniqueKeyCol(groups[idxB]!, a);
        } else if (idxA !== idxB) {
            const first = Math.min(idxA, idxB);
            const second = Math.max(idxA, idxB);
            for (const col of groups[second]!) addUniqueKeyCol(groups[first]!, col);
            groups.splice(second, 1);
        }
    }
    return groups;
}

function lookupCatalogTable(
    catalog: SqlCatalog,
    schemaName: string | undefined,
    tableName: string,
    defaultSchema: string | undefined,
): {readonly schema: string; readonly table: SqlCatalogTable} | null {
    if (schemaName !== undefined) {
        const table = catalog[schemaName]?.[tableName];
        return table ? {schema: schemaName, table} : null;
    }
    if (defaultSchema !== undefined) {
        const table = catalog[defaultSchema]?.[tableName];
        if (table) return {schema: defaultSchema, table};
    }
    const publicTable = catalog['public']?.[tableName];
    if (publicTable) return {schema: 'public', table: publicTable};
    const schemas = Object.keys(catalog);
    if (schemas.length === 1) {
        const onlySchema = schemas[0]!;
        const table = catalog[onlySchema]?.[tableName];
        if (table) return {schema: onlySchema, table};
    }
    return null;
}

function emptySource(label: string): JoinSource {
    return {
        label,
        pk: null,
        candidateKeys: [],
        relations: [],
        usingColumns: new Set(),
        usingAliases: new Map(),
        equivalences: [],
    };
}

function sourceFromDerivedRelation(
    alias: string,
    schema: string | null,
    table: string | null,
    hasExplicitAlias: boolean,
    derived: DerivedRelation,
): JoinSource {
    const toKey = (cols: readonly string[]): readonly KeyCol[] =>
        cols.map(column => ({qualifier: alias, column}));
    const pk = derived.pk && derived.pk.length > 0 ? toKey(derived.pk) : null;
    const candidateKeys: (readonly KeyCol[])[] = [];
    if (pk) candidateKeys.push(pk);
    for (const unique of derived.uniques) {
        if (unique.length > 0) candidateKeys.push(toKey(unique));
    }
    const knownColumns = new Set<string>(derived.columns ?? []);
    if (derived.pk) {
        for (const col of derived.pk) knownColumns.add(col);
    }
    for (const unique of derived.uniques) {
        for (const col of unique) knownColumns.add(col);
    }
    return {
        ...emptySource(alias),
        pk,
        candidateKeys,
        relations: [{
            alias,
            schema,
            table,
            hasExplicitAlias,
            knownColumns,
            hasFullColumns: derived.columns !== null,
        }],
    };
}

function resolveRangeVar(
    rangeVar: RangeVar,
    ctx: ValidationContext,
    cteScope: CteScope,
    allowCte = true,
): JoinSource {
    const relname = rangeVar.relname ?? '';
    const alias = rangeVar.alias?.aliasname ?? relname;
    const hasExplicitAlias = rangeVar.alias?.aliasname !== undefined;

    if (allowCte && rangeVar.schemaname === undefined) {
        const cte = cteScope.get(relname);
        if (cte) {
            return sourceFromDerivedRelation(alias, null, relname, hasExplicitAlias, cte);
        }
    }

    const found = lookupCatalogTable(ctx.catalog, rangeVar.schemaname, relname, ctx.defaultSchema);
    if (!found) {
        return {
            ...emptySource(alias || relname),
            relations: [{
                alias,
                schema: rangeVar.schemaname ?? ctx.defaultSchema ?? null,
                table: relname,
                hasExplicitAlias,
                knownColumns: new Set(),
                hasFullColumns: false,
            }],
        };
    }
    return sourceFromDerivedRelation(alias, found.schema, relname, hasExplicitAlias, {
        pk: found.table.pk.length > 0 ? found.table.pk : null,
        uniques: found.table.uniques,
        columns: found.table.columns ?? null,
    });
}

function parseColumnRef(colRef: ColumnRef): ParsedColRef | null {
    const fields = colRef.fields;
    if (!fields || fields.length === 0) return null;
    const names: string[] = [];
    for (const field of fields) {
        if ('String' in field && field.String.sval !== undefined) {
            names.push(field.String.sval);
        } else {
            return null;
        }
    }
    if (names.length === 1) {
        return {kind: 'unqualified', column: names[0]!};
    }
    if (names.length === 2) {
        return {kind: 'qualified', qualifier: names[0]!, column: names[1]!};
    }
    if (names.length === 3) {
        return {kind: 'schemaQualified', schema: names[0]!, table: names[1]!, column: names[2]!};
    }
    return null;
}

function resolveColRefInSource(ref: ParsedColRef, source: JoinSource): KeyCol | null {
    if (ref.kind === 'qualified') {
        const usingCols = source.usingAliases.get(ref.qualifier);
        if (usingCols?.has(ref.column)) {
            return {qualifier: ref.qualifier, column: ref.column};
        }
        const match = source.relations.find(rel => rel.alias === ref.qualifier);
        return match ? {qualifier: match.alias, column: ref.column} : null;
    }
    if (ref.kind === 'schemaQualified') {
        const match = source.relations.find(rel =>
            !rel.hasExplicitAlias && rel.table === ref.table && rel.schema === ref.schema);
        return match ? {qualifier: match.alias, column: ref.column} : null;
    }
    if (source.usingColumns.has(ref.column)) {
        return {qualifier: null, column: ref.column};
    }
    const directMatches = source.relations.filter(rel => rel.knownColumns.has(ref.column));
    if (directMatches.length === 1) {
        return {qualifier: directMatches[0]!.alias, column: ref.column};
    }
    const keyMatches: KeyCol[] = [];
    for (const key of source.candidateKeys) {
        for (const col of key) {
            if (col.column === ref.column) addUniqueKeyCol(keyMatches, col);
        }
    }
    if (keyMatches.length === 1) return keyMatches[0]!;
    return null;
}

function collectColumnRefs(node: Node | undefined, out: ParsedColRef[]): void {
    if (!node || typeof node !== 'object') return;
    if ('ColumnRef' in node) {
        const parsed = parseColumnRef(node.ColumnRef);
        if (parsed) out.push(parsed);
        return;
    }
    if ('SelectStmt' in node || 'SubLink' in node) {
        return;
    }
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) {
                if (item && typeof item === 'object') collectColumnRefs(item as Node, out);
            }
        } else if (value && typeof value === 'object') {
            collectColumnRefs(value as Node, out);
        }
    }
}

function expressionReferencesSource(expr: Node, source: JoinSource, otherSource: JoinSource): boolean {
    const refs: ParsedColRef[] = [];
    collectColumnRefs(expr, refs);
    for (const ref of refs) {
        const inSource = resolveColRefInSource(ref, source) !== null;
        const inOther = resolveColRefInSource(ref, otherSource) !== null;
        if (inSource || (inSource && inOther)) return true;
    }
    return false;
}

type EqualityPair = {readonly left: Node; readonly right: Node};

function extractAndEqualities(node: Node | undefined, out: EqualityPair[]): void {
    if (!node) return;
    if ('BoolExpr' in node) {
        const boolExpr: BoolExpr = node.BoolExpr;
        if (boolExpr.boolop === 'AND_EXPR' && boolExpr.args) {
            for (const arg of boolExpr.args) extractAndEqualities(arg, out);
        }
        return;
    }
    if ('A_Expr' in node) {
        const expr: A_Expr = node.A_Expr;
        const isEq = (expr.kind === 'AEXPR_OP' && expr.name?.length === 1 && 'String' in expr.name[0]! && expr.name[0]!.String.sval === '=')
            || expr.kind === 'AEXPR_NOT_DISTINCT';
        if (isEq && expr.lexpr && expr.rexpr) {
            if ('RowExpr' in expr.lexpr && 'RowExpr' in expr.rexpr) {
                const lArgs = expr.lexpr.RowExpr.args ?? [];
                const rArgs = expr.rexpr.RowExpr.args ?? [];
                if (lArgs.length === rArgs.length) {
                    for (let i = 0; i < lArgs.length; i++) {
                        out.push({left: lArgs[i]!, right: rArgs[i]!});
                    }
                }
            } else {
                out.push({left: expr.lexpr, right: expr.rexpr});
            }
        }
    }
}

function addWithEquivalences(covered: KeyCol[], col: KeyCol, equivalences: readonly (readonly KeyCol[])[]): void {
    addUniqueKeyCol(covered, col);
    for (const group of equivalences) {
        if (group.some(member => sameKeyCol(member, col))) {
            for (const member of group) addUniqueKeyCol(covered, member);
        }
    }
}

function coveredColumnsForSide(
    equalities: readonly EqualityPair[],
    side: JoinSource,
    otherSide: JoinSource,
): KeyCol[] {
    const covered: KeyCol[] = [];
    const trySide = (candidate: Node, counterpart: Node) => {
        if (!('ColumnRef' in candidate)) return;
        const parsed = parseColumnRef(candidate.ColumnRef);
        if (!parsed) return;
        const resolved = resolveColRefInSource(parsed, side);
        if (!resolved) return;
        if (expressionReferencesSource(counterpart, side, otherSide)) return;
        addWithEquivalences(covered, resolved, side.equivalences);
    };
    for (const {left, right} of equalities) {
        trySide(left, right);
        trySide(right, left);
    }
    return covered;
}

function collectCrossSideColumnPairs(
    equalities: readonly EqualityPair[],
    left: JoinSource,
    right: JoinSource,
): (readonly [KeyCol, KeyCol])[] {
    const pairs: (readonly [KeyCol, KeyCol])[] = [];
    for (const eq of equalities) {
        if (!('ColumnRef' in eq.left) || !('ColumnRef' in eq.right)) continue;
        const lRef = parseColumnRef(eq.left.ColumnRef);
        const rRef = parseColumnRef(eq.right.ColumnRef);
        if (!lRef || !rRef) continue;
        const lInLeft = resolveColRefInSource(lRef, left);
        const rInRight = resolveColRefInSource(rRef, right);
        if (lInLeft && rInRight) {
            pairs.push([lInLeft, rInRight]);
            continue;
        }
        const lInRight = resolveColRefInSource(lRef, right);
        const rInLeft = resolveColRefInSource(rRef, left);
        if (lInRight && rInLeft) {
            pairs.push([rInLeft, lInRight]);
        }
    }
    return pairs;
}

function resolveUsingColsInSource(colName: string, source: JoinSource): KeyCol[] {
    const matches: KeyCol[] = [];
    if (source.usingColumns.has(colName)) {
        addUniqueKeyCol(matches, {qualifier: null, column: colName});
    }
    for (const rel of source.relations) {
        if (rel.knownColumns.has(colName)) {
            addUniqueKeyCol(matches, {qualifier: rel.alias, column: colName});
        }
    }
    for (const key of source.candidateKeys) {
        for (const col of key) {
            if (col.column === colName) addUniqueKeyCol(matches, col);
        }
    }
    if (matches.length === 0 && source.relations.length === 1) {
        addUniqueKeyCol(matches, {qualifier: source.relations[0]!.alias, column: colName});
    }
    return matches;
}

function extractNaturalJoinColumns(left: JoinSource, right: JoinSource): string[] | null {
    if (left.relations.length === 0 || right.relations.length === 0) return null;
    if (!left.relations.every(r => r.hasFullColumns) || !right.relations.every(r => r.hasFullColumns)) {
        return null;
    }
    const leftCols = new Set<string>(left.usingColumns);
    for (const rel of left.relations) {
        for (const col of rel.knownColumns) leftCols.add(col);
    }
    const rightCols = new Set<string>(right.usingColumns);
    for (const rel of right.relations) {
        for (const col of rel.knownColumns) rightCols.add(col);
    }
    const common: string[] = [];
    for (const col of leftCols) {
        if (rightCols.has(col)) common.push(col);
    }
    return common;
}

function coversAnyCandidateKey(covered: readonly KeyCol[], source: JoinSource): boolean {
    for (const key of source.candidateKeys) {
        if (key.length > 0 && key.every(col => covered.some(c => sameKeyCol(c, col)))) {
            return true;
        }
    }
    return false;
}

function applyUsingProjection(
    key: readonly KeyCol[],
    usingCols: ReadonlySet<string>,
    usingAlias: string | null,
): readonly KeyCol[] {
    if (usingCols.size === 0) return key;
    const projected: KeyCol[] = [];
    for (const col of key) {
        const next: KeyCol = usingCols.has(col.column)
            ? {qualifier: usingAlias, column: col.column}
            : col;
        addUniqueKeyCol(projected, next);
    }
    return projected;
}

function applyDeclaredNewPk(
    base: JoinSource,
    directives: JoinDirectives,
    errors: SqlValidationError[],
): JoinSource {
    if (directives.invalidNewPk) {
        errors.push({
            rule: 'missing-new-pk',
            message: `La directiva /* new-pk ... */ en "${base.label}" debe indicar al menos una columna.`,
        });
        return {...base, pk: null, candidateKeys: []};
    }
    if (directives.newPk) {
        return {
            ...base,
            pk: directives.newPk,
            candidateKeys: [directives.newPk],
        };
    }
    return base;
}

function stringNodesToNames(nodes: readonly Node[] | undefined): string[] {
    const names: string[] = [];
    for (const node of nodes ?? []) {
        if ('String' in node && node.String.sval !== undefined) {
            names.push(node.String.sval);
        }
    }
    return names;
}

function applyColumnAliases(derived: DerivedRelation, colAliases: readonly string[]): DerivedRelation {
    if (colAliases.length === 0 || !derived.columns) return derived;
    const rename = new Map<string, string>();
    const newColumns: string[] = [];
    for (let i = 0; i < derived.columns.length; i++) {
        const original = derived.columns[i]!;
        const aliased = colAliases[i] ?? original;
        rename.set(original, aliased);
        newColumns.push(aliased);
    }
    const mapKey = (key: readonly string[]) => key.map(col => rename.get(col) ?? col);
    return {
        pk: derived.pk ? mapKey(derived.pk) : null,
        uniques: derived.uniques.map(mapKey),
        columns: newColumns,
    };
}

function evaluateRangeSubselect(
    subselect: RangeSubselect,
    ctx: ValidationContext,
    cteScope: CteScope,
): JoinSource {
    const alias = subselect.alias?.aliasname ?? '(subquery)';
    const colAliases = stringNodesToNames(subselect.alias?.colnames);
    if (subselect.subquery && 'SelectStmt' in subselect.subquery) {
        const result = validateSelectStmt(subselect.subquery.SelectStmt, ctx, cteScope);
        const derived = applyColumnAliases(result.derived, colAliases);
        return sourceFromDerivedRelation(alias, null, null, subselect.alias?.aliasname !== undefined, derived);
    }
    walkNestedSelects(subselect.subquery, ctx, cteScope);
    return emptySource(alias);
}

function evaluateRangeFunction(
    func: RangeFunction,
    ctx: ValidationContext,
    cteScope: CteScope,
): JoinSource {
    walkNestedSelects(func.functions, ctx, cteScope);
    const colAliases = stringNodesToNames(func.alias?.colnames);
    let fallbackName = '(function)';
    const firstItem = func.functions?.[0];
    if (firstItem && 'List' in firstItem) {
        const firstCall = firstItem.List.items?.[0];
        if (firstCall && 'FuncCall' in firstCall) {
            const names = stringNodesToNames(firstCall.FuncCall.funcname);
            if (names.length > 0) fallbackName = names.at(-1)!;
        }
    }
    const alias = func.alias?.aliasname ?? fallbackName;
    const knownColumns = new Set<string>(colAliases);
    if (knownColumns.size === 0 && fallbackName !== '(function)') {
        knownColumns.add(alias);
    }
    return {
        ...emptySource(alias),
        relations: [{
            alias,
            schema: null,
            table: null,
            hasExplicitAlias: func.alias?.aliasname !== undefined,
            knownColumns,
            hasFullColumns: colAliases.length > 0,
        }],
    };
}

function evaluateFromNode(node: Node, ctx: ValidationContext, cteScope: CteScope): JoinSource {
    if ('RangeVar' in node) {
        return resolveRangeVar(node.RangeVar, ctx, cteScope);
    }
    if ('JoinExpr' in node) {
        return evaluateJoinExpr(node.JoinExpr, ctx, cteScope);
    }
    if ('RangeSubselect' in node) {
        return evaluateRangeSubselect(node.RangeSubselect, ctx, cteScope);
    }
    if ('RangeFunction' in node) {
        return evaluateRangeFunction(node.RangeFunction, ctx, cteScope);
    }
    walkNestedSelects(node, ctx, cteScope);
    return emptySource('(source)');
}

function evaluateJoinExpr(join: JoinExpr, ctx: ValidationContext, cteScope: CteScope): JoinSource {
    const left = join.larg ? evaluateFromNode(join.larg, ctx, cteScope) : emptySource('(left)');
    const right = join.rarg ? evaluateFromNode(join.rarg, ctx, cteScope) : emptySource('(right)');
    walkNestedSelects(join.quals, ctx, cteScope);

    const relations = [...left.relations, ...right.relations];
    const label = `${left.label} JOIN ${right.label}`;

    const isCrossJoin = join.jointype === 'JOIN_INNER'
        && join.quals === undefined
        && (join.usingClause === undefined || join.usingClause.length === 0)
        && !join.isNatural;

    const span = locateJoinSpan(ctx.scanned, join, isCrossJoin);
    const directives = directivesForJoin(ctx.scanned, span);

    const usingColumns = new Set<string>([...left.usingColumns, ...right.usingColumns]);
    const usingAliases = new Map<string, ReadonlySet<string>>([
        ...left.usingAliases,
        ...right.usingAliases,
    ]);
    const baseEquivalences = [...left.equivalences, ...right.equivalences];

    if (isCrossJoin) {
        if (!directives.allowCrossJoin) {
            ctx.errors.push({
                rule: 'cross-join',
                message: `CROSS JOIN entre "${left.label}" y "${right.label}" requiere una directiva /* allow-cross-join "..." */.`,
            });
            return {
                label,
                pk: null,
                candidateKeys: [],
                relations,
                usingColumns,
                usingAliases,
                equivalences: baseEquivalences,
            };
        }
        const autoPk = left.pk && right.pk ? mergeKeyCols(left.pk, right.pk) : null;
        const crossBase: JoinSource = {
            label,
            pk: autoPk,
            candidateKeys: autoPk ? [autoPk] : [],
            relations,
            usingColumns,
            usingAliases,
            equivalences: baseEquivalences,
        };
        return applyDeclaredNewPk(crossBase, directives, ctx.errors);
    }

    const activeUsingCols = new Set<string>();
    const usingAlias = join.join_using_alias?.aliasname ?? null;
    if (join.usingClause && join.usingClause.length > 0) {
        for (const item of join.usingClause) {
            if ('String' in item && item.String.sval !== undefined) {
                activeUsingCols.add(item.String.sval);
            }
        }
    } else if (join.isNatural) {
        const common = extractNaturalJoinColumns(left, right);
        if (common) {
            for (const col of common) activeUsingCols.add(col);
        }
    }

    for (const col of activeUsingCols) {
        if (usingAlias === null) usingColumns.add(col);
    }
    if (usingAlias !== null && activeUsingCols.size > 0) {
        usingAliases.set(usingAlias, new Set(activeUsingCols));
    }

    const equalities: EqualityPair[] = [];
    extractAndEqualities(join.quals, equalities);

    const leftCovered = coveredColumnsForSide(equalities, left, right);
    const rightCovered = coveredColumnsForSide(equalities, right, left);

    const eqPairs: (readonly [KeyCol, KeyCol])[] = join.jointype === 'JOIN_INNER'
        ? collectCrossSideColumnPairs(equalities, left, right)
        : [];

    for (const colName of activeUsingCols) {
        const leftMatches = resolveUsingColsInSource(colName, left);
        const rightMatches = resolveUsingColsInSource(colName, right);
        for (const col of leftMatches) addWithEquivalences(leftCovered, col, left.equivalences);
        for (const col of rightMatches) addWithEquivalences(rightCovered, col, right.equivalences);
        const mergedCol: KeyCol = {qualifier: usingAlias, column: colName};
        if (join.jointype === 'JOIN_INNER') {
            for (const lCol of leftMatches) eqPairs.push([lCol, mergedCol]);
            for (const rCol of rightMatches) eqPairs.push([rCol, mergedCol]);
        } else if (join.jointype === 'JOIN_LEFT') {
            for (const lCol of leftMatches) eqPairs.push([lCol, mergedCol]);
        }
    }

    const equivalences = mergeEquivalences(baseEquivalences, eqPairs);

    const coversLeft = coversAnyCandidateKey(leftCovered, left);
    const coversRight = coversAnyCandidateKey(rightCovered, right);

    if (!coversLeft && !coversRight) {
        if (!directives.allowJoinNoPk) {
            ctx.errors.push({
                rule: 'join-no-pk',
                message: `JOIN entre "${left.label}" y "${right.label}" no cubre la clave primaria ni una restricción UNIQUE NOT NULL de ninguno de los dos lados.`,
            });
            return {
                label,
                pk: null,
                candidateKeys: [],
                relations,
                usingColumns,
                usingAliases,
                equivalences,
            };
        }
        if (directives.invalidNewPk || !directives.newPk || directives.newPk.length === 0) {
            ctx.errors.push({
                rule: 'missing-new-pk',
                message: `JOIN entre "${left.label}" y "${right.label}" con /* allow-join-no-pk */ requiere declarar la PK resultante con /* new-pk col1, ... */.`,
            });
            return {
                label,
                pk: null,
                candidateKeys: [],
                relations,
                usingColumns,
                usingAliases,
                equivalences,
            };
        }
        return {
            label,
            pk: directives.newPk,
            candidateKeys: [directives.newPk],
            relations,
            usingColumns,
            usingAliases,
            equivalences,
        };
    }

    const rawPk = coversLeft && !coversRight ? right.pk : left.pk;
    const rawKeys: (readonly KeyCol[])[] = [];
    if (coversLeft && coversRight) {
        rawKeys.push(...left.candidateKeys);
        if (join.jointype === 'JOIN_INNER') rawKeys.push(...right.candidateKeys);
    } else if (coversLeft) {
        rawKeys.push(...right.candidateKeys);
    } else {
        rawKeys.push(...left.candidateKeys);
    }

    const resultPk = rawPk ? applyUsingProjection(rawPk, activeUsingCols, usingAlias) : null;
    const resultKeys = rawKeys.map(key => applyUsingProjection(key, activeUsingCols, usingAlias));

    return applyDeclaredNewPk(
        {
            label,
            pk: resultPk,
            candidateKeys: resultKeys,
            relations,
            usingColumns,
            usingAliases,
            equivalences,
        },
        directives,
        ctx.errors,
    );
}

function evaluateImplicitJoin(
    left: JoinSource,
    right: JoinSource,
    rightNode: Node,
    whereClause: Node | undefined,
    whereEqualities: readonly EqualityPair[],
    includeWhereDirectives: boolean,
    ctx: ValidationContext,
): JoinSource {
    const relations = [...left.relations, ...right.relations];
    const label = `${left.label}, ${right.label}`;
    const usingColumns = new Set<string>([...left.usingColumns, ...right.usingColumns]);
    const usingAliases = new Map<string, ReadonlySet<string>>([
        ...left.usingAliases,
        ...right.usingAliases,
    ]);

    const directives = directivesForImplicitJoinNode(
        ctx.scanned,
        rightNode,
        includeWhereDirectives ? whereClause : undefined,
    );

    const leftCovered = coveredColumnsForSide(whereEqualities, left, right);
    const rightCovered = coveredColumnsForSide(whereEqualities, right, left);
    const eqPairs = collectCrossSideColumnPairs(whereEqualities, left, right);
    const equivalences = mergeEquivalences([...left.equivalences, ...right.equivalences], eqPairs);

    const coversLeft = coversAnyCandidateKey(leftCovered, left);
    const coversRight = coversAnyCandidateKey(rightCovered, right);

    if (coversLeft || coversRight) {
        const resultPk = coversLeft && !coversRight ? right.pk : left.pk;
        const resultKeys: (readonly KeyCol[])[] = [];
        if (coversLeft && coversRight) {
            resultKeys.push(...left.candidateKeys, ...right.candidateKeys);
        } else if (coversLeft) {
            resultKeys.push(...right.candidateKeys);
        } else {
            resultKeys.push(...left.candidateKeys);
        }
        return applyDeclaredNewPk(
            {label, pk: resultPk, candidateKeys: resultKeys, relations, usingColumns, usingAliases, equivalences},
            directives,
            ctx.errors,
        );
    }

    if (directives.allowCrossJoin) {
        const autoPk = left.pk && right.pk ? mergeKeyCols(left.pk, right.pk) : null;
        return applyDeclaredNewPk(
            {label, pk: autoPk, candidateKeys: autoPk ? [autoPk] : [], relations, usingColumns, usingAliases, equivalences},
            directives,
            ctx.errors,
        );
    }

    if (directives.allowJoinNoPk) {
        if (directives.invalidNewPk || !directives.newPk || directives.newPk.length === 0) {
            ctx.errors.push({
                rule: 'missing-new-pk',
                message: `JOIN implícito entre "${left.label}" y "${right.label}" con /* allow-join-no-pk */ requiere declarar la PK resultante con /* new-pk col1, ... */.`,
            });
            return {label, pk: null, candidateKeys: [], relations, usingColumns, usingAliases, equivalences};
        }
        return {
            label,
            pk: directives.newPk,
            candidateKeys: [directives.newPk],
            relations,
            usingColumns,
            usingAliases,
            equivalences,
        };
    }

    const isPureCross = whereClause === undefined;
    ctx.errors.push({
        rule: isPureCross ? 'cross-join' : 'join-no-pk',
        message: isPureCross
            ? `JOIN cartesiano implícito entre "${left.label}" y "${right.label}" requiere una directiva /* allow-cross-join "..." */.`
            : `JOIN implícito entre "${left.label}" y "${right.label}" no cubre la clave primaria ni una restricción UNIQUE NOT NULL de ninguno de los dos lados.`,
    });
    return {label, pk: null, candidateKeys: [], relations, usingColumns, usingAliases, equivalences};
}

function expressionHasAggregateOrSrf(node: unknown): boolean {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) {
        return node.some(expressionHasAggregateOrSrf);
    }
    const record = node as Record<string, unknown>;
    if ('SelectStmt' in record || 'SubLink' in record) return false;
    if ('FuncCall' in record) {
        const funcCall = record['FuncCall'] as {
            funcname?: Node[];
            agg_star?: boolean;
            agg_distinct?: boolean;
            agg_order?: Node[];
            agg_filter?: Node;
            over?: unknown;
        };
        if (funcCall.over) return false;
        if (funcCall.agg_star || funcCall.agg_distinct || funcCall.agg_order || funcCall.agg_filter) return true;
        const names = stringNodesToNames(funcCall.funcname);
        const name = names.at(-1)?.toLowerCase() ?? '';
        if (SET_RETURNING_OR_AGG_FUNCTIONS.has(name)) return true;
    }
    return Object.values(record).some(expressionHasAggregateOrSrf);
}

function deriveSelectRelation(stmt: SelectStmt, fromSource: JoinSource | null): DerivedRelation {
    const targets = stmt.targetList ?? [];
    let hasWildcard = false;
    const starAliases = new Set<string>();
    const projectedCols: string[] = [];
    const targetEntries: {readonly outName: string | null; readonly sourceCol: KeyCol | null}[] = [];
    let hasAggOrSrf = false;

    for (const node of targets) {
        if (!('ResTarget' in node)) continue;
        const resTarget: ResTarget = node.ResTarget;
        if (expressionHasAggregateOrSrf(resTarget.val)) hasAggOrSrf = true;

        if (resTarget.val && 'ColumnRef' in resTarget.val) {
            const fields = resTarget.val.ColumnRef.fields ?? [];
            const last = fields.at(-1);
            if (last && 'A_Star' in last) {
                if (fields.length === 1) {
                    hasWildcard = true;
                } else if (fields.length === 2 && 'String' in fields[0]! && fields[0]!.String.sval) {
                    starAliases.add(fields[0]!.String.sval);
                }
                targetEntries.push({outName: null, sourceCol: null});
                continue;
            }
            const parsed = parseColumnRef(resTarget.val.ColumnRef);
            const colName = parsed ? parsed.column : null;
            const outName = resTarget.name ?? colName;
            const sourceCol = parsed && fromSource ? resolveColRefInSource(parsed, fromSource) : null;
            if (outName) projectedCols.push(outName);
            targetEntries.push({outName, sourceCol});
            continue;
        }
        const outName = resTarget.name ?? null;
        if (outName) projectedCols.push(outName);
        targetEntries.push({outName, sourceCol: null});
    }

    const columns: readonly string[] | null = !hasWildcard && starAliases.size === 0 && projectedCols.length > 0
        ? projectedCols
        : null;

    // 1. GROUP BY defines a guaranteed PK when every group item is projected
    if (stmt.groupClause && stmt.groupClause.length > 0) {
        const groupCols: string[] = [];
        let allResolved = true;
        for (const item of stmt.groupClause) {
            if ('GroupingSet' in item) {
                allResolved = false;
                break;
            }
            if ('A_Const' in item && item.A_Const.ival?.ival !== undefined) {
                const entry = targetEntries[item.A_Const.ival.ival - 1];
                if (entry?.outName) {
                    if (!groupCols.includes(entry.outName)) groupCols.push(entry.outName);
                } else {
                    allResolved = false;
                    break;
                }
                continue;
            }
            if ('ColumnRef' in item) {
                const parsed = parseColumnRef(item.ColumnRef);
                const resolved = parsed && fromSource ? resolveColRefInSource(parsed, fromSource) : null;
                let matchedOut: string | null = null;
                if (resolved) {
                    const entry = targetEntries.find(e => e.sourceCol && sameKeyCol(e.sourceCol, resolved));
                    if (entry?.outName) matchedOut = entry.outName;
                }
                if (!matchedOut && parsed) {
                    const entry = targetEntries.find(e => e.outName === parsed.column);
                    if (entry?.outName) matchedOut = entry.outName;
                }
                if (matchedOut) {
                    if (!groupCols.includes(matchedOut)) groupCols.push(matchedOut);
                } else {
                    allResolved = false;
                    break;
                }
                continue;
            }
            allResolved = false;
            break;
        }
        if (allResolved && groupCols.length > 0) {
            return {pk: groupCols, uniques: [], columns};
        }
        return {pk: null, uniques: [], columns};
    }

    // 2. Map underlying candidate keys through targetList if no aggregates/SRFs
    const projectedKeys: string[][] = [];
    if (!hasAggOrSrf && fromSource) {
        const projectKeyCol = (col: KeyCol): string | null => {
            const equivalentCols: KeyCol[] = [col];
            addWithEquivalences(equivalentCols, col, fromSource.equivalences);
            for (const candidate of equivalentCols) {
                const entry = targetEntries.find(e => e.sourceCol && sameKeyCol(e.sourceCol, candidate));
                if (entry?.outName) return entry.outName;
            }
            if (hasWildcard || (col.qualifier !== null && starAliases.has(col.qualifier))) {
                return col.column;
            }
            return null;
        };
        for (const key of fromSource.candidateKeys) {
            if (key.length === 0) continue;
            const mapped: string[] = [];
            let complete = true;
            for (const col of key) {
                const out = projectKeyCol(col);
                if (!out) {
                    complete = false;
                    break;
                }
                if (!mapped.includes(out)) mapped.push(out);
            }
            if (complete && mapped.length > 0) projectedKeys.push(mapped);
        }
    }

    // 3. SELECT DISTINCT / DISTINCT ON also guarantees uniqueness of projected tuple
    if (stmt.distinctClause && stmt.distinctClause.length > 0) {
        const isPlainDistinct = stmt.distinctClause.length === 1 && Object.keys(stmt.distinctClause[0]!).length === 0;
        if (isPlainDistinct) {
            if (projectedKeys.length > 0) {
                return {pk: projectedKeys[0]!, uniques: projectedKeys.slice(1), columns};
            }
            if (columns && columns.length > 0) {
                return {pk: columns, uniques: [], columns};
            }
        } else {
            const distinctCols: string[] = [];
            let allResolved = true;
            for (const item of stmt.distinctClause) {
                if ('ColumnRef' in item) {
                    const parsed = parseColumnRef(item.ColumnRef);
                    const resolved = parsed && fromSource ? resolveColRefInSource(parsed, fromSource) : null;
                    const entry = targetEntries.find(e =>
                        (resolved && e.sourceCol && sameKeyCol(e.sourceCol, resolved))
                        || (parsed && e.outName === parsed.column));
                    if (entry?.outName) {
                        if (!distinctCols.includes(entry.outName)) distinctCols.push(entry.outName);
                    } else {
                        allResolved = false;
                        break;
                    }
                } else {
                    allResolved = false;
                    break;
                }
            }
            if (allResolved && distinctCols.length > 0) {
                return {pk: distinctCols, uniques: projectedKeys, columns};
            }
        }
    }

    return {
        pk: projectedKeys[0] ?? null,
        uniques: projectedKeys.slice(1),
        columns,
    };
}

function validateWithClause(
    withClause: WithClause | undefined,
    ctx: ValidationContext,
    outerCtes: CteScope,
): CteScope {
    if (!withClause?.ctes || withClause.ctes.length === 0) return outerCtes;
    const scope = new Map<string, DerivedRelation>(outerCtes);
    for (const node of withClause.ctes) {
        if (!('CommonTableExpr' in node)) continue;
        const cte: CommonTableExpr = node.CommonTableExpr;
        const name = cte.ctename;
        if (name && withClause.recursive) {
            scope.set(name, {pk: null, uniques: [], columns: null});
        }
        let derived: DerivedRelation = {pk: null, uniques: [], columns: null};
        if (cte.ctequery) {
            if ('SelectStmt' in cte.ctequery) {
                const res = validateSelectStmt(cte.ctequery.SelectStmt, ctx, scope);
                derived = applyColumnAliases(res.derived, stringNodesToNames(cte.aliascolnames));
            } else {
                validateStatementNode(cte.ctequery, undefined, ctx, scope);
            }
        }
        if (name) {
            scope.set(name, derived);
        }
    }
    return scope;
}

function walkNestedSelects(node: unknown, ctx: ValidationContext, cteScope: CteScope): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const item of node) walkNestedSelects(item, ctx, cteScope);
        return;
    }
    const record = node as Record<string, unknown>;
    if ('SelectStmt' in record && record['SelectStmt'] && typeof record['SelectStmt'] === 'object') {
        validateSelectStmt(record['SelectStmt'] as SelectStmt, ctx, cteScope);
        return;
    }
    for (const child of Object.values(record)) {
        walkNestedSelects(child, ctx, cteScope);
    }
}

function validateSelectStmt(
    stmt: SelectStmt,
    ctx: ValidationContext,
    outerCtes: CteScope,
): {readonly resultPk: readonly KeyCol[] | null; readonly derived: DerivedRelation} {
    const cteScope = validateWithClause(stmt.withClause, ctx, outerCtes);

    if (stmt.op && stmt.op !== 'SETOP_NONE') {
        if (stmt.larg) validateSelectStmt(stmt.larg, ctx, cteScope);
        if (stmt.rarg) validateSelectStmt(stmt.rarg, ctx, cteScope);
        walkNestedSelects(stmt.sortClause, ctx, cteScope);
        walkNestedSelects(stmt.limitCount, ctx, cteScope);
        walkNestedSelects(stmt.limitOffset, ctx, cteScope);
        return {resultPk: [], derived: {pk: null, uniques: [], columns: null}};
    }

    let fromSource: JoinSource | null = null;
    if (stmt.fromClause && stmt.fromClause.length > 0) {
        fromSource = evaluateFromNode(stmt.fromClause[0]!, ctx, cteScope);
        if (stmt.fromClause.length > 1) {
            const whereEqualities: EqualityPair[] = [];
            extractAndEqualities(stmt.whereClause, whereEqualities);
            for (let i = 1; i < stmt.fromClause.length; i++) {
                const nextNode = stmt.fromClause[i]!;
                const nextSource = evaluateFromNode(nextNode, ctx, cteScope);
                fromSource = evaluateImplicitJoin(
                    fromSource,
                    nextSource,
                    nextNode,
                    stmt.whereClause,
                    whereEqualities,
                    i === stmt.fromClause.length - 1,
                    ctx,
                );
            }
        }
    }

    walkNestedSelects(stmt.targetList, ctx, cteScope);
    walkNestedSelects(stmt.whereClause, ctx, cteScope);
    walkNestedSelects(stmt.groupClause, ctx, cteScope);
    walkNestedSelects(stmt.havingClause, ctx, cteScope);
    walkNestedSelects(stmt.windowClause, ctx, cteScope);
    walkNestedSelects(stmt.valuesLists, ctx, cteScope);
    walkNestedSelects(stmt.sortClause, ctx, cteScope);
    walkNestedSelects(stmt.limitCount, ctx, cteScope);
    walkNestedSelects(stmt.limitOffset, ctx, cteScope);

    const derived = deriveSelectRelation(stmt, fromSource);
    return {
        resultPk: fromSource ? fromSource.pk : [],
        derived,
    };
}

function validateInsertStmt(stmt: InsertStmt, ctx: ValidationContext, outerCtes: CteScope): void {
    const cteScope = validateWithClause(stmt.withClause, ctx, outerCtes);
    if (stmt.selectStmt && 'SelectStmt' in stmt.selectStmt) {
        validateSelectStmt(stmt.selectStmt.SelectStmt, ctx, cteScope);
    } else {
        walkNestedSelects(stmt.selectStmt, ctx, cteScope);
    }
    walkNestedSelects(stmt.onConflictClause, ctx, cteScope);
    walkNestedSelects(stmt.returningClause, ctx, cteScope);
}

function validateUpdateStmt(stmt: UpdateStmt, ctx: ValidationContext, outerCtes: CteScope): void {
    const cteScope = validateWithClause(stmt.withClause, ctx, outerCtes);
    if (stmt.fromClause && stmt.fromClause.length > 0 && stmt.relation) {
        let current = resolveRangeVar(stmt.relation, ctx, cteScope, false);
        const whereEqualities: EqualityPair[] = [];
        extractAndEqualities(stmt.whereClause, whereEqualities);
        for (let i = 0; i < stmt.fromClause.length; i++) {
            const nextNode = stmt.fromClause[i]!;
            const nextSource = evaluateFromNode(nextNode, ctx, cteScope);
            current = evaluateImplicitJoin(
                current,
                nextSource,
                nextNode,
                stmt.whereClause,
                whereEqualities,
                i === stmt.fromClause.length - 1,
                ctx,
            );
        }
    }
    walkNestedSelects(stmt.targetList, ctx, cteScope);
    walkNestedSelects(stmt.whereClause, ctx, cteScope);
    walkNestedSelects(stmt.returningClause, ctx, cteScope);
}

function validateDeleteStmt(stmt: DeleteStmt, ctx: ValidationContext, outerCtes: CteScope): void {
    const cteScope = validateWithClause(stmt.withClause, ctx, outerCtes);
    if (stmt.usingClause && stmt.usingClause.length > 0 && stmt.relation) {
        let current = resolveRangeVar(stmt.relation, ctx, cteScope, false);
        const whereEqualities: EqualityPair[] = [];
        extractAndEqualities(stmt.whereClause, whereEqualities);
        for (let i = 0; i < stmt.usingClause.length; i++) {
            const nextNode = stmt.usingClause[i]!;
            const nextSource = evaluateFromNode(nextNode, ctx, cteScope);
            current = evaluateImplicitJoin(
                current,
                nextSource,
                nextNode,
                stmt.whereClause,
                whereEqualities,
                i === stmt.usingClause.length - 1,
                ctx,
            );
        }
    }
    walkNestedSelects(stmt.whereClause, ctx, cteScope);
    walkNestedSelects(stmt.returningClause, ctx, cteScope);
}

function validateMergeStmt(stmt: MergeStmt, ctx: ValidationContext, outerCtes: CteScope): void {
    const cteScope = validateWithClause(stmt.withClause, ctx, outerCtes);
    if (stmt.relation && stmt.sourceRelation) {
        const target = resolveRangeVar(stmt.relation, ctx, cteScope, false);
        const source = evaluateFromNode(stmt.sourceRelation, ctx, cteScope);
        const equalities: EqualityPair[] = [];
        extractAndEqualities(stmt.joinCondition, equalities);
        evaluateImplicitJoin(target, source, stmt.sourceRelation, stmt.joinCondition, equalities, true, ctx);
    }
    walkNestedSelects(stmt.joinCondition, ctx, cteScope);
    walkNestedSelects(stmt.mergeWhenClauses, ctx, cteScope);
    walkNestedSelects(stmt.returningClause, ctx, cteScope);
}

function validateCreateTrigStmt(stmt: CreateTrigStmt, raw: RawStmt | undefined, ctx: ValidationContext): void {
    const trigName = stmt.trigname ?? '';
    const funcNames = stringNodesToNames(stmt.funcname);
    const funcName = funcNames.at(-1) ?? '';
    if (!trigName || !funcName || trigName === funcName) return;

    const stmtStart = raw?.stmt_location ?? 0;
    const stmtEnd = raw?.stmt_len !== undefined && raw.stmt_len > 0
        ? stmtStart + raw.stmt_len
        : ctx.scanned.utf8.length;
    const directives = directivesForRange(ctx.scanned, stmtStart, stmtEnd);
    if (!directives.allowTriggerNameMismatch) {
        ctx.errors.push({
            rule: 'trigger-name-mismatch',
            message: `El trigger "${trigName}" invoca a la función "${funcName}" con nombre distinto; requiere /* allow-trigger-name-mismatch "..." */.`,
        });
    }
}

function validateStatementNode(
    stmt: Node,
    raw: RawStmt | undefined,
    ctx: ValidationContext,
    outerCtes: CteScope,
): readonly KeyCol[] | null {
    if ('SelectStmt' in stmt) {
        return validateSelectStmt(stmt.SelectStmt, ctx, outerCtes).resultPk;
    }
    if ('InsertStmt' in stmt) {
        validateInsertStmt(stmt.InsertStmt, ctx, outerCtes);
        return [];
    }
    if ('UpdateStmt' in stmt) {
        validateUpdateStmt(stmt.UpdateStmt, ctx, outerCtes);
        return [];
    }
    if ('DeleteStmt' in stmt) {
        validateDeleteStmt(stmt.DeleteStmt, ctx, outerCtes);
        return [];
    }
    if ('MergeStmt' in stmt) {
        validateMergeStmt(stmt.MergeStmt, ctx, outerCtes);
        return [];
    }
    if ('CreateTrigStmt' in stmt) {
        validateCreateTrigStmt(stmt.CreateTrigStmt, raw, ctx);
        return [];
    }
    walkNestedSelects(stmt, ctx, outerCtes);
    return [];
}

export function validateSql(
    sql: string,
    catalog: SqlCatalog,
    options: ValidateSqlOptions = {},
): SqlValidationResult {
    if (sql.trim() === '') {
        return {valid: false, errors: [{rule: 'syntax-error', message: 'La consulta SQL está vacía.'}]};
    }
    let parsed;
    let scanned: ScannedSql;
    try {
        parsed = parseSync(sql);
        scanned = scanSql(sql);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {valid: false, errors: [{rule: 'syntax-error', message: `Error de sintaxis SQL: ${message}`}]};
    }

    const ctx: ValidationContext = {
        catalog,
        defaultSchema: options.defaultSchema,
        scanned,
        errors: [],
    };
    const emptyCtes: CteScope = new Map();
    let lastResultPk: readonly KeyCol[] | null = [];
    for (const raw of parsed.stmts ?? []) {
        const stmt = raw.stmt;
        if (!stmt) continue;
        lastResultPk = validateStatementNode(stmt, raw, ctx, emptyCtes);
    }

    if (ctx.errors.length > 0) {
        return {valid: false, errors: ctx.errors};
    }
    return {
        valid: true,
        resultPk: (lastResultPk ?? []).map(formatKeyCol),
    };
}

export class SqlValidationFailure extends Error {
    readonly sql: string;
    readonly errors: readonly SqlValidationError[];
    constructor(sql: string, errors: readonly SqlValidationError[]) {
        super(`Consulta SQL inválida: ${errors.map(error => `[${error.rule}] ${error.message}`).join('; ')}`);
        this.name = 'SqlValidationFailure';
        this.sql = sql;
        this.errors = errors;
    }
}

export function assertValidSql(
    sql: string,
    catalog: SqlCatalog,
    options: ValidateSqlOptions = {},
): readonly string[] {
    const result = validateSql(sql, catalog, options);
    if (!result.valid) {
        throw new SqlValidationFailure(sql, result.errors);
    }
    return result.resultPk;
}

export type SqlQueryable = Pick<Pool, 'query'>;

export type SqlValidator = {
    readonly catalog: SqlCatalog;
    readonly defaultSchema: string;
    readonly validate: (sql: string) => SqlValidationResult;
    readonly assertValid: (sql: string) => readonly string[];
    readonly wrapPool: <T extends SqlQueryable>(pool: T) => T;
};

const VALIDATED_TAG = Symbol('ssot2026.sqlValidatorTag');

function extractQuerySql(input: unknown): string | null {
    if (typeof input === 'string') return input;
    if (typeof input === 'object' && input !== null && 'text' in input) {
        const text = (input as {readonly text?: unknown}).text;
        if (typeof text === 'string') return text;
    }
    return null;
}

function wrapQueryable<T extends SqlQueryable>(
    target: T,
    tag: object,
    validate: (sql: string) => SqlValidationResult,
): T {
    if ((target as Record<symbol, unknown>)[VALIDATED_TAG] === tag) {
        return target;
    }
    const proxy = new Proxy(target, {
        get(obj, prop) {
            if (prop === VALIDATED_TAG) return tag;
            if (prop === 'query') {
                return function validatedQuery(...args: readonly unknown[]): unknown {
                    const sql = extractQuerySql(args[0]);
                    if (sql !== null) {
                        const result = validate(sql);
                        if (!result.valid) {
                            const failure = new SqlValidationFailure(sql, result.errors);
                            const last = args.at(-1);
                            if (typeof last === 'function') {
                                Reflect.apply(last, undefined, [failure]);
                                return undefined;
                            }
                            return Promise.reject(failure);
                        }
                    }
                    const original = Reflect.get(obj, 'query', obj);
                    if (typeof original !== 'function') {
                        throw new TypeError('El objeto no expone el método query.');
                    }
                    return Reflect.apply(original, obj, args);
                };
            }
            if (prop === 'connect') {
                const original = Reflect.get(obj, 'connect', obj);
                if (typeof original !== 'function') return original;
                return function validatedConnect(...args: readonly unknown[]): unknown {
                    const last = args.at(-1);
                    if (typeof last === 'function') {
                        const wrappedCallback = (error: unknown, client: unknown, done: unknown): void => {
                            if (error || !client || typeof client !== 'object') {
                                Reflect.apply(last, undefined, [error, client, done]);
                                return;
                            }
                            const wrappedClient = wrapQueryable(client as SqlQueryable, tag, validate);
                            Reflect.apply(last, undefined, [error, wrappedClient, done]);
                        };
                        return Reflect.apply(original, obj, [...args.slice(0, -1), wrappedCallback]);
                    }
                    const pending = Reflect.apply(original, obj, args);
                    if (pending && typeof pending === 'object' && 'then' in pending) {
                        return (pending as Promise<SqlQueryable>).then(client =>
                            client && typeof client === 'object' ? wrapQueryable(client, tag, validate) : client);
                    }
                    return pending;
                };
            }
            const value = Reflect.get(obj, prop, obj);
            return typeof value === 'function' ? value.bind(obj) : value;
        },
    });
    return proxy;
}

const validatorCache = new WeakMap<AppSystem, SqlValidator>();

export function createSqlValidator(system: AppSystem): SqlValidator {
    const cached = validatorCache.get(system);
    if (cached) return cached;
    const catalog = catalogFromSystem(system);
    const defaultSchema = systemSchema(system);
    const validate = (sql: string): SqlValidationResult => validateSql(sql, catalog, {defaultSchema});
    const assertValid = (sql: string): readonly string[] => assertValidSql(sql, catalog, {defaultSchema});
    const validator: SqlValidator = {
        catalog,
        defaultSchema,
        validate,
        assertValid,
        wrapPool: <T extends SqlQueryable>(pool: T): T => wrapQueryable(pool, validator, validate),
    };
    validatorCache.set(system, validator);
    return validator;
}

export function createValidatedPool<T extends SqlQueryable>(system: AppSystem, pool: T): T {
    return createSqlValidator(system).wrapPool(pool);
}
