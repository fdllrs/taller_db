import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure} from './framework.js';

export type LocalidadConClubes = {
    readonly provincia: string;
    readonly nombre_provincia: string;
    readonly localidad: string;
    readonly nombre: string;
};

export const listarLocalidadesParams = defineRecord(padelContext, {});

export const listarLocalidadesProcedure = defineProcedure({
    name: 'listar_localidades',
    params: listarLocalidadesParams,
    async handler({db}): Promise<readonly LocalidadConClubes[]> {
        const {rows} = await db.query<LocalidadConClubes>(
            `SELECT l.provincia, p.nombre AS nombre_provincia, l.localidad, l.nombre
             FROM ssot.localidades l
             INNER JOIN ssot.provincias p ON p.provincia = l.provincia
             WHERE EXISTS (
                 SELECT 1
                 FROM ssot.clubes c
                 WHERE c.provincia = l.provincia AND c.localidad = l.localidad
             )
             ORDER BY p.nombre, l.nombre, l.provincia, l.localidad`,
        );
        return rows;
    },
});
