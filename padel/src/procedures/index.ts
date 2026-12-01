import type {Express} from 'express';
import type {Pool} from 'pg';
import type {Authentication} from 'ssot2026';
import {registerProcedures, type AnyProcedureDefinition} from './framework.js';
import {abrirPartidaProcedure} from './abrir-partida.js';
import {agendaProcedure} from './agenda.js';
import {buscarHorariosProcedure} from './buscar-horarios.js';
import {cambiarHorarioReservaProcedure} from './cambiar-horario-reserva.js';
import {cancelarReservaProcedure} from './cancelar-reserva.js';
import {guardarCanchaProcedure} from './guardar-cancha.js';
import {guardarHorarioProcedure} from './guardar-horario.js';
import {listarClubesProcedure} from './listar-clubes.js';
import {listarLocalidadesProcedure} from './listar-localidades.js';
import {listarPartidasAbiertasProcedure} from './listar-partidas-abiertas.js';
import {misClubesProcedure} from './mis-clubes.js';
import {misReservasProcedure} from './mis-reservas.js';
import {reservarProcedure} from './reservar.js';
import {salirProcedure} from './salir.js';
import {unirseProcedure} from './unirse.js';
import {ventanaDeReservaProcedure} from './ventana-de-reserva.js';
import {verClubProcedure} from './ver-club.js';

export {
    agendaParams,
    agendaProcedure,
    type AgendaCancha,
    type AgendaHorario,
    type AgendaPartida,
    type AgendaReserva,
    type AgendaResult,
} from './agenda.js';
export {
    assertClubEncargado,
    blockIndexToTime,
    defineProcedure,
    isPgUniqueViolation,
    parseProcedureParams,
    procedureError,
    readArgentinaClock,
    registerProcedures,
    timeToBlockIndex,
    withTransaction,
    type AnyProcedureDefinition,
    type ArgentinaWindow,
    type ProcedureContext,
    type ProcedureDefinition,
    type ProcedureParams,
    type ProcedureParamsDef,
} from './framework.js';
export {
    abrirPartidaParams,
    abrirPartidaProcedure,
} from './abrir-partida.js';
export {
    buscarHorariosParams,
    buscarHorariosProcedure,
    type HorarioDisponible,
    type OpcionHorario,
} from './buscar-horarios.js';
export {
    cambiarHorarioReservaParams,
    cambiarHorarioReservaProcedure,
} from './cambiar-horario-reserva.js';
export {
    cancelarReservaParams,
    cancelarReservaProcedure,
} from './cancelar-reserva.js';
export {
    guardarCanchaParams,
    guardarCanchaProcedure,
} from './guardar-cancha.js';
export {
    guardarHorarioParams,
    guardarHorarioProcedure,
} from './guardar-horario.js';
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
    listarPartidasAbiertasParams,
    listarPartidasAbiertasProcedure,
    type PartidaAbierta,
} from './listar-partidas-abiertas.js';
export {
    misClubesParams,
    misClubesProcedure,
    type ClubEncargado,
} from './mis-clubes.js';
export {
    misReservasParams,
    misReservasProcedure,
    type MisReservasPartida,
    type MisReservasResult,
    type PartidaUnida,
    type ReservaPropia,
} from './mis-reservas.js';
export {
    assertReservaScheduleValid,
    deleteReservaCascade,
    insertReservaWithBlocks,
    type ReservaClave,
} from './reserva-helpers.js';
export {
    reservarParams,
    reservarProcedure,
} from './reservar.js';
export {
    salirParams,
    salirProcedure,
} from './salir.js';
export {
    unirseParams,
    unirseProcedure,
} from './unirse.js';
export {
    ventanaDeReservaParams,
    ventanaDeReservaProcedure,
    type VentanaDeReserva,
} from './ventana-de-reserva.js';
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
    ventanaDeReservaProcedure as AnyProcedureDefinition,
    buscarHorariosProcedure as AnyProcedureDefinition,
    listarClubesProcedure as AnyProcedureDefinition,
    verClubProcedure as AnyProcedureDefinition,
    reservarProcedure as AnyProcedureDefinition,
    cancelarReservaProcedure as AnyProcedureDefinition,
    misReservasProcedure as AnyProcedureDefinition,
    abrirPartidaProcedure as AnyProcedureDefinition,
    listarPartidasAbiertasProcedure as AnyProcedureDefinition,
    unirseProcedure as AnyProcedureDefinition,
    salirProcedure as AnyProcedureDefinition,
    misClubesProcedure as AnyProcedureDefinition,
    agendaProcedure as AnyProcedureDefinition,
    guardarCanchaProcedure as AnyProcedureDefinition,
    guardarHorarioProcedure as AnyProcedureDefinition,
    cambiarHorarioReservaProcedure as AnyProcedureDefinition,
];

export function registerProcedureApi(app: Express, pool: Pool, auth: Authentication): void {
    registerProcedures(app, pool, auth, padelProcedures);
}
