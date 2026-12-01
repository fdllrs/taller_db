import {defineRecord} from 'system-definition';
import {padelContext} from '../system.js';
import {
    assertClubEncargado,
    defineProcedure,
    procedureError,
    timeToBlockIndex,
    withTransaction,
} from './framework.js';

export const guardarHorarioParams = defineRecord(padelContext, {
    club: {type: 'text', nullable: false},
    dia_semana: {type: 'posInteger', nullable: false},
    apertura: {type: 'hora_bloque', nullable: true},
    cierre: {type: 'hora_bloque', nullable: true},
});

export const guardarHorarioProcedure = defineProcedure({
    name: 'guardar_horario',
    params: guardarHorarioParams,
    validators: ['validarDiaSemana'],
    async handler({pool, user, params}): Promise<Record<string, never>> {
        const apertura = params.apertura ?? null;
        const cierre = params.cierre ?? null;

        return withTransaction(pool, async client => {
            await assertClubEncargado(client, params.club, user.usuario);

            if (apertura === null && cierre === null) {
                await client.query(
                    `DELETE FROM ssot.horarios
                     WHERE club = $1 AND dia_semana = $2`,
                    [params.club, params.dia_semana],
                );
                return {};
            }

            if (apertura === null || cierre === null) {
                throw procedureError(
                    409,
                    'horario_incompleto',
                    'Tenés que indicar apertura y cierre, o dejar ambos vacíos para cerrar ese día.',
                );
            }

            if (timeToBlockIndex(cierre) <= timeToBlockIndex(apertura)) {
                throw procedureError(
                    409,
                    'cierre_antes_de_apertura',
                    'El cierre debe ser posterior a la apertura.',
                );
            }

            await client.query(
                `INSERT INTO ssot.horarios (club, dia_semana, apertura, cierre)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (club, dia_semana) DO UPDATE SET
                     apertura = EXCLUDED.apertura,
                     cierre = EXCLUDED.cierre`,
                [params.club, params.dia_semana, apertura, cierre],
            );

            return {};
        });
    },
});
