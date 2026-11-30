import type {Express} from 'express';
import type {Pool} from 'pg';
import type {Authentication} from 'ssot2026';
import {registerProcedures, type AnyProcedureDefinition} from './framework.js';
import {listarClubesProcedure} from './listar-clubes.js';
import {listarLocalidadesProcedure} from './listar-localidades.js';
import {verClubProcedure} from './ver-club.js';

export {
    defineProcedure,
    parseProcedureParams,
    procedureError,
    readArgentinaClock,
    registerProcedures,
    withTransaction,
    type AnyProcedureDefinition,
    type ArgentinaWindow,
    type ProcedureContext,
    type ProcedureDefinition,
    type ProcedureParams,
    type ProcedureParamsDef,
} from './framework.js';
export {
    listarClubesParams,
    listarClubesProcedure,
    type CanchaResumen,
    type ClubListado,
    type HorarioFila,
} from './listar-clubes.js';
export {
    listarLocalidadesParams,
    listarLocalidadesProcedure,
    type LocalidadConClubes,
} from './listar-localidades.js';
export {
    verClubParams,
    verClubProcedure,
    type BloqueEstado,
    type CanchaConBloques,
    type ClubDetalle,
    type HorarioDia,
} from './ver-club.js';

export const padelProcedures: readonly AnyProcedureDefinition[] = [
    listarLocalidadesProcedure as AnyProcedureDefinition,
    listarClubesProcedure as AnyProcedureDefinition,
    verClubProcedure as AnyProcedureDefinition,
];

export function registerProcedureApi(app: Express, pool: Pool, auth: Authentication): void {
    registerProcedures(app, pool, auth, padelProcedures);
}
