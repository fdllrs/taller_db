import type {Pool} from 'pg';
import {quotePgIdentifier as quote} from '@system-definition/postgres-migrations';
import {systemSchema, type AppSystem, type EntityName, type StoredRow} from './app-system.js';
import {entityTable} from './entity-write.js';

/** Static backend queries use SSOT field names; values remain SQL parameters. */
export function entitySql<S extends AppSystem, E extends EntityName<S>>(system: S, name: E) {
    type Field = keyof StoredRow<S, E> & string;
    const table = entityTable(name, systemSchema(system));
    const column = (field: Field): string => quote(field);
    return {
        table, column,
        select<const Fields extends readonly [Field, ...Field[]]>(...fields: Fields) {
            return {
                fields,
                query(db: Pick<Pool, 'query'>, suffix = '', values: unknown[] = []) {
                    return db.query<Pick<StoredRow<S, E>, Fields[number]>>(
                        `SELECT ${fields.map(column).join(', ')} FROM ${table} ${suffix}`, values);
                },
            };
        },
    };
}
