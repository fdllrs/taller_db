import {scanSync, type ScanToken} from 'libpg-query';
import type {JoinExpr, Node} from '@pgsql/types';

export type DirectiveKeyCol = {
    readonly qualifier: string | null;
    readonly column: string;
};

export type JoinDirectives = {
    readonly allowJoinNoPk: boolean;
    readonly allowCrossJoin: boolean;
    readonly allowTriggerNameMismatch: boolean;
    readonly newPk: readonly DirectiveKeyCol[] | null;
    readonly invalidNewPk: boolean;
};

type IndexedToken = {
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly upper: string;
    readonly tokenName: string;
    readonly keywordKind: number;
    readonly parenDepth: number;
};

type IndexedComment = {
    readonly start: number;
    readonly end: number;
    readonly parenDepth: number;
    readonly directives: JoinDirectives;
};

export type ScannedSql = {
    readonly utf8: Buffer;
    readonly codeTokens: readonly IndexedToken[];
    readonly directiveComments: readonly IndexedComment[];
};

export type TokenSpan = {
    readonly startIdx: number;
    readonly endIdx: number;
    readonly startByte: number;
    readonly endByte: number;
    readonly depth: number;
    readonly isCrossJoin: boolean;
};

const JOIN_MODIFIERS = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS', 'NATURAL']);
const JOIN_PREFIXES = new Set(['INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'NATURAL']);
const CLAUSE_BOUNDARIES = new Set([
    'WHERE',
    'GROUP',
    'HAVING',
    'WINDOW',
    'ORDER',
    'LIMIT',
    'OFFSET',
    'FETCH',
    'FOR',
    'UNION',
    'INTERSECT',
    'EXCEPT',
    'RETURNING',
    'INTO',
    'SET',
    'VALUES',
]);

const DIRECTIVE_KEYWORDS = new Set([
    'allow-join-no-pk',
    'allow-cross-join',
    'allow-trigger-name-mismatch',
    'new-pk',
]);

export function emptyDirectives(): JoinDirectives {
    return {
        allowJoinNoPk: false,
        allowCrossJoin: false,
        allowTriggerNameMismatch: false,
        newPk: null,
        invalidNewPk: false,
    };
}

export function mergeDirectives(list: readonly JoinDirectives[]): JoinDirectives {
    let allowJoinNoPk = false;
    let allowCrossJoin = false;
    let allowTriggerNameMismatch = false;
    let newPk: readonly DirectiveKeyCol[] | null = null;
    let invalidNewPk = false;
    for (const item of list) {
        if (item.allowJoinNoPk) allowJoinNoPk = true;
        if (item.allowCrossJoin) allowCrossJoin = true;
        if (item.allowTriggerNameMismatch) allowTriggerNameMismatch = true;
        if (item.newPk !== null) newPk = item.newPk;
        if (item.invalidNewPk) invalidNewPk = true;
    }
    return {allowJoinNoPk, allowCrossJoin, allowTriggerNameMismatch, newPk, invalidNewPk};
}

function hasAnyDirective(d: JoinDirectives): boolean {
    return d.allowJoinNoPk || d.allowCrossJoin || d.allowTriggerNameMismatch || d.newPk !== null || d.invalidNewPk;
}

function foldPgIdentifier(raw: string): string {
    return raw.replace(/[A-Z]/g, ch => ch.toLowerCase());
}

function skipWhitespace(text: string, pos: number): number {
    while (pos < text.length && /\s/.test(text[pos]!)) pos++;
    return pos;
}

function readQuotedString(text: string, pos: number): {readonly value: string; readonly next: number} | null {
    const quote = text[pos];
    if (quote !== '"' && quote !== "'") return null;
    let i = pos + 1;
    let value = '';
    while (i < text.length) {
        const ch = text[i]!;
        if (ch === '\\' && i + 1 < text.length) {
            value += text[i + 1]!;
            i += 2;
            continue;
        }
        if (ch === quote) {
            if (text[i + 1] === quote) {
                value += quote;
                i += 2;
                continue;
            }
            return {value, next: i + 1};
        }
        value += ch;
        i++;
    }
    return null;
}

function readIdentifier(text: string, pos: number): {readonly name: string; readonly next: number} | null {
    const p = skipWhitespace(text, pos);
    if (p >= text.length) return null;
    if (text[p] === '"') {
        const quoted = readQuotedString(text, p);
        return quoted ? {name: quoted.value, next: quoted.next} : null;
    }
    const match = /^[\p{L}_][\p{L}\p{N}_$]*/u.exec(text.slice(p));
    if (!match) return null;
    // Stop if this unquoted word is actually a kebab-case directive keyword
    const kebabMatch = /^[a-z]+(?:-[a-z]+)+/.exec(text.slice(p));
    if (kebabMatch && DIRECTIVE_KEYWORDS.has(kebabMatch[0])) return null;
    return {name: foldPgIdentifier(match[0]), next: p + match[0].length};
}

function readColumnSpec(text: string, pos: number): {readonly col: DirectiveKeyCol; readonly next: number} | null {
    const first = readIdentifier(text, pos);
    if (!first) return null;
    const afterFirst = skipWhitespace(text, first.next);
    if (text[afterFirst] === '.') {
        const second = readIdentifier(text, afterFirst + 1);
        if (!second) return null;
        return {col: {qualifier: first.name, column: second.name}, next: second.next};
    }
    return {col: {qualifier: null, column: first.name}, next: first.next};
}

export function parseCommentDirectives(commentText: string): JoinDirectives {
    let body = commentText;
    if (body.startsWith('/*')) body = body.slice(2);
    if (body.endsWith('*/')) body = body.slice(0, -2);

    let allowJoinNoPk = false;
    let allowCrossJoin = false;
    let allowTriggerNameMismatch = false;
    let newPk: DirectiveKeyCol[] | null = null;
    let invalidNewPk = false;

    let pos = 0;
    while (pos < body.length) {
        pos = skipWhitespace(body, pos);
        if (pos >= body.length) break;

        const keywordMatch = /^(allow-join-no-pk|allow-cross-join|allow-trigger-name-mismatch|new-pk)(?=$|[\s"'/*])/u.exec(
            body.slice(pos),
        );
        if (!keywordMatch) {
            // Skip past quoted string or non-whitespace chunk
            const quoted = readQuotedString(body, pos);
            if (quoted) {
                pos = quoted.next;
            } else {
                while (pos < body.length && !/\s/.test(body[pos]!)) pos++;
            }
            continue;
        }

        const keyword = keywordMatch[1]!;
        pos += keyword.length;

        if (keyword === 'allow-join-no-pk' || keyword === 'allow-cross-join' || keyword === 'allow-trigger-name-mismatch') {
            if (keyword === 'allow-join-no-pk') allowJoinNoPk = true;
            if (keyword === 'allow-cross-join') allowCrossJoin = true;
            if (keyword === 'allow-trigger-name-mismatch') allowTriggerNameMismatch = true;
            const after = skipWhitespace(body, pos);
            const reason = readQuotedString(body, after);
            if (reason) pos = reason.next;
            continue;
        }

        if (keyword === 'new-pk') {
            const cols: DirectiveKeyCol[] = [];
            while (pos < body.length) {
                const spec = readColumnSpec(body, pos);
                if (!spec) break;
                cols.push(spec.col);
                pos = skipWhitespace(body, spec.next);
                if (body[pos] === ',') {
                    pos++;
                } else {
                    break;
                }
            }
            if (cols.length === 0) {
                invalidNewPk = true;
            } else {
                newPk = cols;
            }
        }
    }

    return {allowJoinNoPk, allowCrossJoin, allowTriggerNameMismatch, newPk, invalidNewPk};
}

export function scanSql(sql: string): ScannedSql {
    const utf8 = Buffer.from(sql, 'utf8');
    const tokens: readonly ScanToken[] = scanSync(sql).tokens;
    const codeTokens: IndexedToken[] = [];
    const directiveComments: IndexedComment[] = [];

    let depth = 0;
    for (const tok of tokens) {
        if (tok.tokenName === 'C_COMMENT') {
            const directives = parseCommentDirectives(tok.text);
            if (hasAnyDirective(directives)) {
                directiveComments.push({
                    start: tok.start,
                    end: tok.end,
                    parenDepth: depth,
                    directives,
                });
            }
            continue;
        }
        if (tok.tokenName === 'SQL_COMMENT') {
            continue;
        }
        let tokDepth = depth;
        if (tok.text === '(') {
            tokDepth = depth;
            depth++;
        } else if (tok.text === ')') {
            depth = Math.max(0, depth - 1);
            tokDepth = depth;
        }
        codeTokens.push({
            start: tok.start,
            end: tok.end,
            text: tok.text,
            upper: tok.text.toUpperCase(),
            tokenName: tok.tokenName,
            keywordKind: tok.keywordKind,
            parenDepth: tokDepth,
        });
    }

    return {utf8, codeTokens, directiveComments};
}

export function astLocationBounds(node: unknown): {readonly min: number; readonly max: number} | null {
    let min = Infinity;
    let max = -1;
    const walk = (value: unknown): void => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            for (const item of value) walk(item);
            return;
        }
        const record = value as Record<string, unknown>;
        const loc = record['location'];
        if (typeof loc === 'number' && loc >= 0) {
            if (loc < min) min = loc;
            if (loc > max) max = loc;
        }
        for (const child of Object.values(record)) walk(child);
    };
    walk(node);
    return max >= 0 ? {min, max} : null;
}

function isStartOfNextJoin(codeTokens: readonly IndexedToken[], idx: number, depth: number): boolean {
    const tok = codeTokens[idx];
    if (!tok || tok.parenDepth !== depth || tok.keywordKind === 0) return false;
    const prev = codeTokens[idx - 1];
    if (prev && prev.text === '.') return false;
    if (tok.upper === 'JOIN') return true;
    if (JOIN_PREFIXES.has(tok.upper)) {
        let nextIdx = idx + 1;
        while (nextIdx < codeTokens.length && codeTokens[nextIdx]!.parenDepth === depth && codeTokens[nextIdx]!.upper === 'OUTER') {
            nextIdx++;
        }
        const next = codeTokens[nextIdx];
        if (next && next.parenDepth === depth && next.keywordKind !== 0 && next.upper === 'JOIN') {
            return true;
        }
    }
    return false;
}

function isClauseBoundary(codeTokens: readonly IndexedToken[], idx: number, depth: number): boolean {
    const tok = codeTokens[idx];
    if (!tok || tok.parenDepth !== depth || tok.keywordKind === 0) return false;
    const prev = codeTokens[idx - 1];
    if (prev && prev.text === '.') return false;
    return CLAUSE_BOUNDARIES.has(tok.upper);
}

function hasNewlineBetween(utf8: Buffer, startByte: number, endByte: number): boolean {
    if (endByte <= startByte) return false;
    return utf8.subarray(startByte, endByte).includes(0x0a);
}

export function locateJoinSpan(scanned: ScannedSql, join: JoinExpr, isCrossJoin: boolean): TokenSpan | null {
    const largBounds = astLocationBounds(join.larg);
    const rargBounds = astLocationBounds(join.rarg);
    const afterByte = largBounds ? largBounds.max : -1;
    const beforeByte = rargBounds ? rargBounds.min : Infinity;

    let joinIdx = -1;
    let bestDepth = Infinity;
    for (let i = 0; i < scanned.codeTokens.length; i++) {
        const tok = scanned.codeTokens[i]!;
        if (tok.start <= afterByte) continue;
        if (tok.start >= beforeByte) break;
        if (tok.keywordKind !== 0 && tok.upper === 'JOIN' && tok.parenDepth < bestDepth) {
            bestDepth = tok.parenDepth;
            joinIdx = i;
        }
    }
    if (joinIdx === -1) return null;

    const depth = scanned.codeTokens[joinIdx]!.parenDepth;
    let startIdx = joinIdx;
    while (startIdx > 0) {
        const prev = scanned.codeTokens[startIdx - 1]!;
        if (prev.parenDepth === depth && prev.keywordKind !== 0 && JOIN_MODIFIERS.has(prev.upper)) {
            startIdx--;
        } else {
            break;
        }
    }

    let endIdx = joinIdx;
    for (let i = joinIdx + 1; i < scanned.codeTokens.length; i++) {
        const tok = scanned.codeTokens[i]!;
        if (tok.parenDepth < depth) break;
        if (tok.parenDepth === depth) {
            if (tok.text === ';' || tok.text === ',') break;
            if (isClauseBoundary(scanned.codeTokens, i, depth)) break;
            if (isStartOfNextJoin(scanned.codeTokens, i, depth)) break;
        }
        endIdx = i;
    }

    return {
        startIdx,
        endIdx,
        startByte: scanned.codeTokens[startIdx]!.start,
        endByte: scanned.codeTokens[endIdx]!.end,
        depth,
        isCrossJoin,
    };
}

function tokenBeginsCrossJoin(codeTokens: readonly IndexedToken[], idx: number, depth: number): boolean {
    const tok = codeTokens[idx];
    if (!tok || tok.parenDepth !== depth || tok.keywordKind === 0) return false;
    return tok.upper === 'CROSS';
}

function prevJoinWasCrossJoin(codeTokens: readonly IndexedToken[], endIdx: number, depth: number): boolean {
    // Walk back within the previous join at the same depth to see if its start keyword is CROSS
    for (let i = endIdx; i >= 0; i--) {
        const tok = codeTokens[i]!;
        if (tok.parenDepth < depth) return false;
        if (tok.parenDepth === depth && tok.keywordKind !== 0) {
            if (tok.upper === 'JOIN') {
                const prev = codeTokens[i - 1];
                return Boolean(prev && prev.parenDepth === depth && prev.keywordKind !== 0 && prev.upper === 'CROSS');
            }
            if (tok.upper === 'FROM' || tok.text === ',' || tok.text === ';') return false;
        }
    }
    return false;
}

function prevTokenBelongsToJoin(codeTokens: readonly IndexedToken[], prevIdx: number, depth: number): boolean {
    for (let i = prevIdx; i >= 0; i--) {
        const tok = codeTokens[i]!;
        if (tok.parenDepth < depth) return false;
        if (tok.parenDepth === depth && tok.keywordKind !== 0) {
            if (tok.upper === 'JOIN') return true;
            if (tok.upper === 'FROM' || tok.upper === 'USING' || tok.text === ',' || tok.text === ';') return false;
        }
    }
    return false;
}

export function directivesForJoin(scanned: ScannedSql, span: TokenSpan | null): JoinDirectives {
    if (!span) return emptyDirectives();
    const matched: JoinDirectives[] = [];
    const {codeTokens, directiveComments, utf8} = scanned;
    const prevTok = span.startIdx > 0 ? codeTokens[span.startIdx - 1] : undefined;
    const nextTok = span.endIdx + 1 < codeTokens.length ? codeTokens[span.endIdx + 1] : undefined;

    const prevGapStart = prevTok ? prevTok.end : 0;
    const nextGapEnd = nextTok ? nextTok.start : Infinity;
    const nextStartsJoin = nextTok !== undefined && isStartOfNextJoin(codeTokens, span.endIdx + 1, span.depth);
    const nextIsCross = nextTok !== undefined && tokenBeginsCrossJoin(codeTokens, span.endIdx + 1, span.depth);
    const prevWasJoin = prevTok !== undefined && prevTokenBelongsToJoin(codeTokens, span.startIdx - 1, span.depth);
    const prevWasCross = prevWasJoin && prevJoinWasCrossJoin(codeTokens, span.startIdx - 1, span.depth);

    // 1. Comments strictly inside [startByte, endByte] at this paren depth
    for (const c of directiveComments) {
        if (c.parenDepth !== span.depth) continue;
        if (c.start >= span.startByte && c.end <= span.endByte) {
            matched.push(c.directives);
        }
    }

    // 2. Trailing comments in [endByte, nextGapEnd]
    let lastTrailingEnd = span.endByte;
    for (const c of directiveComments) {
        if (c.parenDepth !== span.depth) continue;
        if (c.start < span.endByte || c.end > nextGapEnd) continue;
        if (!nextStartsJoin) {
            matched.push(c.directives);
            lastTrailingEnd = c.end;
            continue;
        }
        const onSameLine = !hasNewlineBetween(utf8, lastTrailingEnd, c.start);
        if (onSameLine) {
            matched.push(c.directives);
            lastTrailingEnd = c.end;
            continue;
        }
        if (c.directives.allowCrossJoin && span.isCrossJoin && !nextIsCross) {
            matched.push(c.directives);
            lastTrailingEnd = c.end;
        }
    }

    // 3. Leading comments in [prevGapStart, startByte]
    let prevChainEnd = prevGapStart;
    for (const c of directiveComments) {
        if (c.parenDepth !== span.depth) continue;
        if (c.start < prevGapStart || c.end > span.startByte) continue;
        if (!prevWasJoin) {
            matched.push(c.directives);
            continue;
        }
        const onPrevSameLine = !hasNewlineBetween(utf8, prevChainEnd, c.start);
        if (onPrevSameLine) {
            prevChainEnd = c.end;
            continue;
        }
        if (c.directives.allowCrossJoin && prevWasCross && !span.isCrossJoin) {
            prevChainEnd = c.end;
            continue;
        }
        matched.push(c.directives);
    }

    return mergeDirectives(matched);
}

export function directivesForRange(
    scanned: ScannedSql,
    startByte: number,
    endByte: number,
    depth?: number,
): JoinDirectives {
    const matched: JoinDirectives[] = [];
    for (const c of scanned.directiveComments) {
        if (depth !== undefined && c.parenDepth !== depth) continue;
        if (c.start >= startByte && c.end <= endByte) {
            matched.push(c.directives);
        }
    }
    return mergeDirectives(matched);
}

export function directivesForImplicitJoinNode(
    scanned: ScannedSql,
    node: Node,
    whereClause?: Node,
): JoinDirectives {
    const bounds = astLocationBounds(node);
    if (!bounds) return emptyDirectives();
    const startTokIdx = scanned.codeTokens.findIndex(tok => tok.start >= bounds.min);
    if (startTokIdx === -1) return emptyDirectives();
    const depth = scanned.codeTokens[startTokIdx]!.parenDepth;
    let endIdx = startTokIdx;
    for (let i = startTokIdx; i < scanned.codeTokens.length; i++) {
        const tok = scanned.codeTokens[i]!;
        if (tok.parenDepth < depth) break;
        if (i > startTokIdx && tok.parenDepth === depth) {
            if (tok.text === ',' || tok.text === ';') break;
            if (isClauseBoundary(scanned.codeTokens, i, depth)) break;
        }
        endIdx = i;
    }
    const prevTok = startTokIdx > 0 ? scanned.codeTokens[startTokIdx - 1] : undefined;
    const nextTok = endIdx + 1 < scanned.codeTokens.length ? scanned.codeTokens[endIdx + 1] : undefined;
    const rangeStart = prevTok ? prevTok.end : 0;
    const rangeEnd = nextTok ? nextTok.start : Infinity;
    const collected: JoinDirectives[] = [directivesForRange(scanned, rangeStart, rangeEnd, depth)];

    if (whereClause) {
        const whereBounds = astLocationBounds(whereClause);
        if (whereBounds) {
            let whereEndIdx = scanned.codeTokens.findIndex(tok => tok.start >= whereBounds.max);
            if (whereEndIdx !== -1) {
                for (let i = whereEndIdx + 1; i < scanned.codeTokens.length; i++) {
                    const tok = scanned.codeTokens[i]!;
                    if (tok.parenDepth < depth) break;
                    if (tok.parenDepth === depth) {
                        if (tok.text === ';') break;
                        if (isClauseBoundary(scanned.codeTokens, i, depth)) break;
                    }
                    whereEndIdx = i;
                }
                const afterWhere = whereEndIdx + 1 < scanned.codeTokens.length
                    ? scanned.codeTokens[whereEndIdx + 1]
                    : undefined;
                const whereStartByte = scanned.codeTokens[whereEndIdx]!.end;
                const whereEndByte = afterWhere ? afterWhere.start : Infinity;
                collected.push(directivesForRange(scanned, whereStartByte, whereEndByte, depth));
            }
        }
    }

    return mergeDirectives(collected);
}
