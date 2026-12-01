import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure, readArgentinaClock} from './framework.js';

export type VentanaDeReserva = {
    readonly desde: string;
    readonly hasta: string;
};

export const ventanaDeReservaParams = defineRecord(padelContext, {});

export const ventanaDeReservaProcedure = defineProcedure({
    name: 'ventana_de_reserva',
    params: ventanaDeReservaParams,
    async handler({db}): Promise<VentanaDeReserva> {
        const {desde, hasta} = await readArgentinaClock(db);
        return {desde, hasta};
    },
});
