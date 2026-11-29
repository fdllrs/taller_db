import type {Pool} from 'pg';
import {quotePgIdentifier as quote} from '@system-definition/postgres-migrations';
import {
    resolveAdministrators,
    resolveAuthEntity,
    systemSchema,
    type AppSystem,
    type AuthCredentialSystem,
} from './app-system.js';
import {entityTable, insertPreparedRow, prepareEntityWrite} from './entity-write.js';
import {createRecoveryCodes} from './credentials.js';
import {createValidatedPool} from './sql-validator.js';

export type BootstrapResult = {created: false} | {created: true; usuario: string; codes: string[]};
export type BootstrapCredentials = {username: string | undefined; password: string | undefined};

export async function initializeUsers<S extends AppSystem>(
    system: S & AuthCredentialSystem<S>,
    rawPool: Pool,
    credentials: BootstrapCredentials = {
        username: process.env['AUTH_ADMIN_USERNAME'],
        password: process.env['AUTH_ADMIN_PASSWORD'],
    },
): Promise<BootstrapResult> {
    const pool = createValidatedPool(system, rawPool);
    const entity = resolveAuthEntity(system, ['id', 'usuario', 'contrasena_hash', 'recuperacion_hashes', 'version_sesion']);
    const administrators = resolveAdministrators(system);
    const schema = systemSchema(system);
    const table = entityTable(entity.name, schema);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${table}:bootstrap`]);
        const existing = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
        if (existing.rows.length) {
            await client.query('COMMIT');
            return {created: false};
        }
        if (!credentials.username || !credentials.password) {
            throw new Error('Configurá AUTH_ADMIN_USERNAME y AUTH_ADMIN_PASSWORD para inicializar la tabla de usuarios vacía.');
        }
        const input = {usuario: credentials.username, contrasena: credentials.password};
        const row = await prepareEntityWrite(system.context, entity, input, 'create');
        const recovery = createRecoveryCodes();
        Object.assign(row, {recuperacion_hashes: recovery.hashes});
        await insertPreparedRow(client, entity, row, schema);
        if (administrators) {
            const adminTable = entityTable(administrators.entity.name, schema);
            await client.query(
                `INSERT INTO ${adminTable} (${quote(administrators.userColumn)}) VALUES ($1) ON CONFLICT DO NOTHING`,
                [row['usuario']],
            );
        }
        await client.query('COMMIT');
        return {created: true, usuario: String(row['usuario']), codes: recovery.codes};
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export function reportInitialization(result: BootstrapResult): void {
    if (result.created) console.log(`Usuario inicial creado: ${result.usuario}. Guardá estos códigos de recuperación; no se mostrarán de nuevo:\n${result.codes.join('\n')}`);
}
