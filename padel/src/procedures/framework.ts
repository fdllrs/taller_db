import express, {type Express} from 'express';
import type {Pool, PoolClient} from 'pg';
import {
    completeRecord,
    instanceProblems,
    isPlainObject,
    problem,
    validateInstance,
    type Problem,
    type RecordDef,
    type RecordInstanceType,
} from 'system-definition';
import {
    ApiFailure,
    apiErrorHandler,
    principal,
    readObject,
    requireUser,
    type AuthenticatedUser,
    type Authentication,
    type SqlQueryable,
} from 'ssot2026';
import {padelContext} from '../system.js';

export type ProcedureParamsDef = RecordDef<typeof padelContext>;

export type ProcedureParams<TParams extends ProcedureParamsDef> = RecordInstanceType<
    typeof padelContext,
    TParams
>;

export type ProcedureContext<TParams> = {
    readonly db: SqlQueryable;
    readonly pool: Pool;
    readonly user: AuthenticatedUser;
    readonly params: TParams;
};

export type ProcedureDefinition<
    TParams extends ProcedureParamsDef = ProcedureParamsDef,
    TResult = unknown,
> = {
    readonly name: string;
    readonly params: TParams;
    readonly validators?: readonly string[];
    readonly handler: (ctx: ProcedureContext<ProcedureParams<TParams>>) => Promise<TResult>;
};

export type AnyProcedureDefinition = {
    readonly name: string;
    readonly params: ProcedureParamsDef;
    readonly validators?: readonly string[];
    readonly handler: (ctx: ProcedureContext<never>) => Promise<unknown>;
};

export function timeToBlockIndex(hora: string): number {
    const hour = Number(hora.slice(0, 2));
    const minute = Number(hora.slice(3, 5));
    return hour * 2 + (minute === 30 ? 1 : 0);
}

export function blockIndexToTime(index: number): string {
    const hour = Math.floor(index / 2);
    const minute = index % 2 === 0 ? '00' : '30';
    return `${String(hour).padStart(2, '0')}:${minute}`;
}

export function defineProcedure<TParams extends ProcedureParamsDef, TResult>(
    definition: ProcedureDefinition<TParams, TResult>,
): ProcedureDefinition<TParams, TResult> {
    return definition;
}

export function procedureError(
    status: number,
    codigo: string,
    message: string,
    problems: readonly Problem[] = [],
): ApiFailure {
    return new ApiFailure(status, message, {problems, codigo});
}

export function isPgUniqueViolation(error: unknown): boolean {
    return error instanceof Error && 'code' in error && String(error.code) === '23505';
}

function shapeProblems(
    body: unknown,
    required: readonly string[],
    optional: readonly string[],
): readonly Problem[] {
    if (!isPlainObject(body)) {
        return [problem(null, 'record.notAnObject', 'blocking')];
    }
    const problems: Problem[] = [];
    for (const name of required) {
        if (!Object.hasOwn(body, name)) {
            problems.push(problem(name, 'field.required', 'blocking'));
        }
    }
    for (const name of Object.keys(body)) {
        if (!required.includes(name) && !optional.includes(name)) {
            problems.push(problem(name, 'field.unexpected', 'blocking'));
        }
    }
    return problems;
}

export function parseProcedureParams<TParams extends ProcedureParamsDef>(
    paramsDef: TParams,
    body: unknown,
    validators?: readonly string[],
): ProcedureParams<TParams> {
    const entries = Object.entries(completeRecord(padelContext, paramsDef));
    const required = entries.filter(([, field]) => !field.nullable).map(([name]) => name);
    const optional = entries.filter(([, field]) => field.nullable).map(([name]) => name);
    let raw: Record<string, unknown>;
    try {
        raw = readObject(body, required, optional);
    } catch {
        const problems = shapeProblems(body, required, optional);
        throw procedureError(
            400,
            'parametros_invalidos',
            'Se deben enviar exactamente los campos indicados por la API.',
            problems,
        );
    }
    const typeProblems = instanceProblems(padelContext, paramsDef, raw);
    const problems = typeProblems.length > 0
        ? typeProblems
        : validators
            ? validateInstance(padelContext.validators, validators, raw)
            : [];
    if (problems.length > 0) {
        throw procedureError(
            400,
            'parametros_invalidos',
            problems.map(p => `${p.field}: ${p.messageKey}`).join('; '),
            problems,
        );
    }
    return raw as ProcedureParams<TParams>;
}

export async function assertClubEncargado(
    db: SqlQueryable,
    club: string,
    usuario: string,
): Promise<void> {
    const authResult = await db.query<{readonly ok: number}>(
        `SELECT 1 AS ok
         FROM ssot.encargados_club
         WHERE club = $1 AND usuario = $2`,
        [club, usuario],
    );
    if (!authResult.rows[0]) {
        throw procedureError(403, 'no_autorizado', 'No sos Encargado de ese Club.');
    }
}

export async function withTransaction<T>(
    pool: Pool,
    run: (client: PoolClient) => Promise<T>,
): Promise<T> {
    const client = await pool.connect();
    let result: T;
    try {
        await client.query('BEGIN');
        result = await run(client);
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
    return result;
}

export type ArgentinaWindow = {
    readonly desde: string;
    readonly hasta: string;
    readonly horaActual: string;
};

export async function readArgentinaClock(db: SqlQueryable): Promise<ArgentinaWindow> {
    const {rows} = await db.query<{
        readonly desde: string;
        readonly hasta: string;
        readonly hora_actual: string;
    }>(
        `SELECT localtimestamp::date AS desde,
                (localtimestamp::date + 14) AS hasta,
                to_char(localtimestamp, 'HH24:MI') AS hora_actual`,
    );
    const row = rows[0]!;
    return {
        desde: row.desde,
        hasta: row.hasta,
        horaActual: row.hora_actual,
    };
}

export function registerProcedures(
    app: Express,
    pool: Pool,
    auth: Authentication,
    procedures: readonly AnyProcedureDefinition[],
): void {
    const router = express.Router();
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    router.use(requireUser(auth));
    router.use(express.json({limit: '64kb'}));

    for (const procedure of procedures) {
        router.post(`/${procedure.name}`, async (req, res) => {
            const user = principal(res);
            const params = parseProcedureParams(procedure.params, req.body, procedure.validators);
            const result = await procedure.handler({
                db: pool,
                pool,
                user,
                params: params as never,
            });
            res.json(result);
        });
    }

    router.use((_req, res) => {
        res.status(404).json({error: 'Procedimiento desconocido.'});
    });
    router.use(apiErrorHandler);
    app.use('/api/procedimientos', router);
}
