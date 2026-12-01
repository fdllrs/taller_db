import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {defineProcedure} from './framework.js';

export type ClubEncargado = {
    readonly club: string;
    readonly nombre: string;
};

export const misClubesParams = defineRecord(padelContext, {});

export const misClubesProcedure = defineProcedure({
    name: 'mis_clubes',
    params: misClubesParams,
    async handler({db, user}): Promise<readonly ClubEncargado[]> {
        const {rows} = await db.query<ClubEncargado>(
            `SELECT c.club, c.nombre
             FROM ssot.encargados_club e
             INNER JOIN ssot.clubes c ON c.club = e.club
             WHERE e.usuario = $1
             ORDER BY c.nombre, c.club`,
            [user.usuario],
        );
        return rows;
    },
});
