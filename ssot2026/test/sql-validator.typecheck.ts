import type {Pool, PoolClient} from 'pg';
import {
    assertValidSql,
    catalogFromSystem,
    createSqlValidator,
    createValidatedPool,
    SqlValidationFailure,
    validateSql,
    type SqlCatalog,
    type SqlValidationError,
    type SqlValidationResult,
    type SqlValidator,
} from '../src/backend/index.js';
import {exampleSystem} from '../src/backend/system.js';

const catalog: SqlCatalog = catalogFromSystem(exampleSystem);
const result: SqlValidationResult = validateSql('SELECT 1', catalog, {defaultSchema: 'ssot'});
if (result.valid) {
    const pk: readonly string[] = result.resultPk;
    void pk;
} else {
    const errs: readonly SqlValidationError[] = result.errors;
    void errs;
}

const pk2: readonly string[] = assertValidSql('SELECT 1', catalog);
void pk2;

const validator: SqlValidator = createSqlValidator(exampleSystem);
const checkPoolType = (pool: Pool): Pool => createValidatedPool(exampleSystem, pool);
const checkClientType = (client: PoolClient): PoolClient => validator.wrapPool(client);
const failure = new SqlValidationFailure('SELECT 1', [{rule: 'join-no-pk', message: 'msg'}]);
const failureSql: string = failure.sql;

void checkPoolType;
void checkClientType;
void failureSql;
