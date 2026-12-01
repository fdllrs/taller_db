import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {assertClubEncargado, defineProcedure, withTransaction} from './framework.js';

export const guardarCanchaParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    cancha: {type: 'posInteger', nullable: false},
    nombre: {type: 'text', nullable: false},
});

export const guardarCanchaProcedure = defineProcedure({
    name: 'guardar_cancha',
    params: guardarCanchaParams,
    validators: ['validarNombreNoVacio'],
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const nombre = params.nombre.trim();

        return withTransaction(pool, async client => {
            await assertClubEncargado(client, params.club, user.usuario);

            await client.query(
                `INSERT INTO ssot.canchas (club, cancha, nombre)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (club, cancha) DO UPDATE SET nombre = EXCLUDED.nombre`,
                [params.club, params.cancha, nombre],
            );

            return {};
        });
    },
});
