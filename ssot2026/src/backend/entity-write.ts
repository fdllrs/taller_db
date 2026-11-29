import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {validateInstance} from 'system-definition';
import {quotePgIdentifier as quote} from '@system-definition/postgres-migrations';
import {validateFields, type AppContext, type AppEntityInfo} from './app-system.js';
import {ApiFailure, readObject} from './api-errors.js';
import {allowedFields} from './column-security.js';
import {hashPassword, readPassword, readUsername} from './credentials.js';

export const entityTable = (name: string, schema = 'ssot'): string => `${quote(schema)}.${quote(name)}`;

export async function prepareEntityWrite(
    context: AppContext,
    entity: AppEntityInfo,
    body: unknown,
    operation: 'create' | 'update',
): Promise<Record<string, unknown>> {
    const fields = Object.values(allowedFields(entity, 'write'));
    const optional = fields.filter(field => operation === 'update' && field.transform === 'password');
    const required = fields.filter(field => !optional.includes(field));
    const input = readObject(body, required.map(field => field.inputName), optional.map(field => field.inputName));
    const supplied = fields.filter(field => Object.hasOwn(input, field.inputName));
    const row = Object.fromEntries(supplied.map(field => [field.name, input[field.inputName]]));
    const problems = validateFields(context, Object.fromEntries(supplied.map(field => [field.name, {...field, type: field.inputType}])), row)
        .map(problem => ({...problem, field: problem.field === null ? null : entity.fields[problem.field]?.inputName ?? problem.field}));
    if (problems.length) throw new ApiFailure(400, problems.map(p => `${p.field ?? ''}: ${p.messageKey}`).join('; '), problems);
    const validation = validateInstance(context.validators ?? {}, entity.validators, row);
    if (validation.length) throw new ApiFailure(400, validation.map(p => p.messageKey).join('; '), validation);
    for (const field of supplied) {
        if (field.transform === 'username') row[field.name] = readUsername(row[field.name]);
        if (field.transform === 'password') row[field.name] = await hashPassword(readPassword(row[field.name]));
    }
    const passwordChanged = supplied.some(field => field.transform === 'password');
    for (const field of Object.values(entity.fields)) {
        const generated = operation === 'create' ? field.onCreate : field.onUpdate;
        if (generated !== null) row[field.name] = generated === 'uuid' ? randomUUID() : '[]';
        if (passwordChanged && field.onPasswordChange === 'empty-array') row[field.name] = '[]';
    }
    return row;
}

export async function insertPreparedRow(
    db: Pick<Pool, 'query'>,
    entity: AppEntityInfo,
    row: Record<string, unknown>,
    schema = 'ssot',
): Promise<void> {
    const names = Object.keys(row);
    await db.query(
        `INSERT INTO ${entityTable(entity.name, schema)} (${names.map(quote).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        names.map(name => row[name]),
    );
}
