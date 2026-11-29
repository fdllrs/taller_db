import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import {
    completeCoreField,
    defineEntities,
    defineEntity,
    defineRecord,
    defineTypes,
    sqlTypes,
    withRecords,
} from 'system-definition';
import {
    assertValidSql,
    baseInputConstraints,
    baseTypeBehaviours,
    baseTypeDefs,
    catalogFromSystem,
    createApp,
    createSqlValidator,
    createValidatedPool,
    defineAppSystem,
    SqlValidationFailure,
    validateSql,
} from 'ssot2026';
import {exampleSystem} from '../dist/backend/system.js';

const hrCatalog = {
    public: {
        departamento: {pk: ['depto'], uniques: []},
        empleados: {pk: ['empleado'], uniques: [['legajo']]},
        pedidos: {pk: ['pedido'], uniques: []},
        cliente: {pk: ['cliente'], uniques: []},
        trimestres: {pk: ['trimestre'], uniques: []},
        asignaciones: {pk: ['trimestre', 'empleado'], uniques: []},
    },
};

test('catalogFromSystem derives PKs, columns, and only UNIQUE NOT NULL keys from AppSystem', () => {
    const catalog = catalogFromSystem(exampleSystem);
    assert.ok(catalog.ssot);
    assert.deepEqual(catalog.ssot.materias.pk, ['cod_mat', 'cod_dep']);
    assert.deepEqual(catalog.ssot.materias.uniques, []);
    assert.deepEqual(catalog.ssot.usuarios.pk, ['id']);
    assert.deepEqual(catalog.ssot.usuarios.uniques, [['usuario']]);
    assert.deepEqual(catalog.ssot.enrolamientos.pk, ['legajo', 'cod_mat', 'cod_dep', 'año', 'cuatrimestre']);
});

test('validateSql accepts valid syntax without joins and returns syntax-error without throwing on bad SQL', () => {
    assert.deepEqual(validateSql('SELECT 1', hrCatalog), {valid: true, resultPk: []});
    assert.deepEqual(validateSql('BEGIN', hrCatalog), {valid: true, resultPk: []});
    assert.deepEqual(validateSql('SELECT * FROM empleados e', hrCatalog), {valid: true, resultPk: ['e.empleado']});

    const bad = validateSql('SELECT FROM WHERE', hrCatalog);
    assert.equal(bad.valid, false);
    assert.equal(bad.errors.length, 1);
    assert.equal(bad.errors[0].rule, 'syntax-error');

    const empty = validateSql('   ', hrCatalog);
    assert.equal(empty.valid, false);
    assert.equal(empty.errors[0].rule, 'syntax-error');
});

test('validateSql accepts JOIN chains covering simple and composite PKs', () => {
    const chain = validateSql(`
        SELECT *
        FROM departamento d
        JOIN empleados e ON e.depto = d.depto
        JOIN pedidos p ON e.empleado = p.empleado
        JOIN cliente c ON c.cliente = p.cliente
    `, hrCatalog);
    assert.deepEqual(chain, {valid: true, resultPk: ['p.pedido']});

    const ssotCatalog = catalogFromSystem(exampleSystem);
    const composite = validateSql(`
        SELECT e.legajo, m.materia
        FROM "ssot"."enrolamientos" e
        JOIN "ssot"."materias" m ON e."cod_mat" = m."cod_mat" AND e."cod_dep" = m."cod_dep"
    `, ssotCatalog, {defaultSchema: 'ssot'});
    assert.deepEqual(composite, {
        valid: true,
        resultPk: ['e.legajo', 'e.cod_mat', 'e.cod_dep', 'e.año', 'e.cuatrimestre'],
    });
});

test('catalogFromSystem excludes nullable UNIQUE keys while keeping UNIQUE NOT NULL keys', () => {
    const types = defineTypes({
        types: baseTypeDefs,
        behaviours: baseTypeBehaviours,
        completeField: (fieldDef, name) => ({
            ...completeCoreField(fieldDef, name),
            isName: false,
            label: name,
            description: '',
            maxLength: 100,
            readable: true,
            visible: true,
            writable: true,
            inputName: name,
            inputType: fieldDef.type,
            inputConstraints: baseInputConstraints[fieldDef.type],
            transform: null,
            onCreate: null,
            onUpdate: null,
            onPasswordChange: null,
        }),
    });
    const account = defineRecord(types, {
        id: {type: 'text', nullable: false},
        usuario: {type: 'text', nullable: false},
        version_sesion: {type: 'text', nullable: false},
        email: {type: 'text', nullable: true},
    });
    const ticket = defineRecord(types, {
        ticket_id: {type: 'integer', nullable: false},
        owner_usuario: {type: 'text', nullable: false},
        owner_email: {type: 'text', nullable: true},
    });
    const context = withRecords(types, {account, ticket});
    const accounts = defineEntity(context, {
        name: 'accounts',
        record: 'account',
        pk: ['id'],
        uks: {
            usuario_not_null: ['usuario'],
            email_nullable: ['email'],
        },
    });
    const tickets = defineEntity(context, {name: 'tickets', record: 'ticket', pk: ['ticket_id']});
    const entities = defineEntities({accounts, tickets});
    const system = defineAppSystem({
        context,
        entities,
        entityLabels: {accounts: 'Cuentas', tickets: 'Tickets'},
        authenticationEntity: 'accounts',
        sqlMapping: {
            text: sqlTypes.text,
            integer: sqlTypes.integer,
            boolean: sqlTypes.boolean,
            posInteger: sqlTypes.integer,
            password: sqlTypes.text,
        },
        schema: 'app',
    });

    const catalog = catalogFromSystem(system);
    assert.deepEqual(catalog.app.accounts.uniques, [['usuario']]);

    const byUniqueNotNull = validateSql(
        'SELECT * FROM app.tickets t JOIN app.accounts a ON a.usuario = t.owner_usuario',
        catalog,
    );
    assert.deepEqual(byUniqueNotNull, {valid: true, resultPk: ['t.ticket_id']});

    const byNullableUnique = validateSql(
        'SELECT * FROM app.tickets t JOIN app.accounts a ON a.email = t.owner_email',
        catalog,
    );
    assert.equal(byNullableUnique.valid, false);
    assert.equal(byNullableUnique.errors[0].rule, 'join-no-pk');
});

test('validateSql rejects joins that do not cover any PK or UNIQUE NOT NULL', () => {
    const partialComposite = validateSql(
        'SELECT * FROM asignaciones a JOIN empleados e ON a.trimestre = e.trimestre_alta',
        hrCatalog,
    );
    assert.equal(partialComposite.valid, false);
    assert.equal(partialComposite.errors[0].rule, 'join-no-pk');

    const orPredicate = validateSql(
        'SELECT * FROM empleados e JOIN pedidos p ON e.empleado = p.empleado OR e.depto = p.depto',
        hrCatalog,
    );
    assert.equal(orPredicate.valid, false);
    assert.equal(orPredicate.errors[0].rule, 'join-no-pk');

    const selfEquality = validateSql(
        'SELECT * FROM empleados e JOIN pedidos p ON e.empleado = e.empleado',
        hrCatalog,
    );
    assert.equal(selfEquality.valid, false);
    assert.equal(selfEquality.errors[0].rule, 'join-no-pk');

    const functionWrappedKey = validateSql(
        'SELECT * FROM empleados e JOIN pedidos p ON lower(e.empleado) = lower(p.empleado)',
        hrCatalog,
    );
    assert.equal(functionWrappedKey.valid, false);
    assert.equal(functionWrappedKey.errors[0].rule, 'join-no-pk');

    const crossWithoutAllow = validateSql(
        'SELECT * FROM empleados e CROSS JOIN trimestres t',
        hrCatalog,
    );
    assert.equal(crossWithoutAllow.valid, false);
    assert.equal(crossWithoutAllow.errors[0].rule, 'cross-join');

    const multipleErrors = validateSql(`
        SELECT *
        FROM empleados e
        JOIN pedidos p ON e.depto = p.depto
        JOIN cliente c ON p.zona = c.zona
    `, hrCatalog);
    assert.equal(multipleErrors.valid, false);
    assert.equal(multipleErrors.errors.length, 2);
    assert.deepEqual(multipleErrors.errors.map(err => err.rule), ['join-no-pk', 'join-no-pk']);
});

test('validateSql supports USING (unaliased resultPk), IS NOT DISTINCT FROM, constant bindings, and INNER equivalence propagation', () => {
    const usingChain = validateSql(`
        SELECT empleado, count(*)
        FROM empleados e
        LEFT JOIN asignaciones a USING (empleado)
        LEFT JOIN trimestres t USING (trimestre)
        GROUP BY empleado
    `, hrCatalog);
    assert.deepEqual(usingChain, {valid: true, resultPk: ['trimestre', 'empleado']});

    const notDistinct = validateSql(
        'SELECT * FROM empleados e JOIN pedidos p ON e.empleado IS NOT DISTINCT FROM p.empleado',
        hrCatalog,
    );
    assert.deepEqual(notDistinct, {valid: true, resultPk: ['p.pedido']});

    const constantPartOfCompositePk = validateSql(
        'SELECT * FROM empleados e LEFT JOIN asignaciones a ON a.empleado = e.empleado AND a.trimestre = $1',
        hrCatalog,
    );
    assert.deepEqual(constantPartOfCompositePk, {valid: true, resultPk: ['e.empleado']});

    const hierarchyCatalog = {
        public: {
            sedes: {pk: ['sede'], uniques: []},
            salas: {pk: ['sede', 'sala'], uniques: []},
            turnos: {pk: ['sede', 'sala', 'fecha', 'hora_inicio'], uniques: []},
        },
    };
    const propagatedInner = validateSql(`
        SELECT *
        FROM sedes se
        INNER JOIN salas sa ON sa.sede = se.sede
        JOIN turnos t ON t.sede = se.sede AND t.sala = sa.sala
    `, hierarchyCatalog);
    assert.deepEqual(propagatedInner, {
        valid: true,
        resultPk: ['t.sede', 't.sala', 't.fecha', 't.hora_inicio'],
    });

    const nonPropagatedLeft = validateSql(`
        SELECT *
        FROM sedes se
        LEFT JOIN salas sa ON sa.sede = se.sede
        JOIN turnos t ON t.sede = se.sede AND t.sala = sa.sala
    `, hierarchyCatalog);
    assert.equal(nonPropagatedLeft.valid, false);
    assert.equal(nonPropagatedLeft.errors[0].rule, 'join-no-pk');
});

test('validateSql handles allow-cross-join, allow-join-no-pk, and mandatory new-pk directives', () => {
    const crossWithAllow = validateSql(`
        SELECT e.empleado, t.trimestre
        FROM empleados e
        CROSS JOIN trimestres t /* allow-cross-join "generar combinaciones faltantes" */
        LEFT JOIN asignaciones a ON e.empleado = a.empleado AND t.trimestre = a.trimestre
        WHERE a.trimestre IS NULL
    `, hrCatalog);
    assert.deepEqual(crossWithAllow, {valid: true, resultPk: ['e.empleado', 't.trimestre']});

    const crossAllowNoReason = validateSql(`
        SELECT * FROM empleados e CROSS JOIN trimestres t /* allow-cross-join */
    `, hrCatalog);
    assert.deepEqual(crossAllowNoReason, {valid: true, resultPk: ['e.empleado', 't.trimestre']});

    const rangeCatalog = {
        public: {
            a: {pk: ['id'], uniques: []},
            b: {pk: ['id'], uniques: []},
            c: {pk: ['c_id'], uniques: []},
        },
    };

    const allowNoPkCombined = validateSql(`
        SELECT *
        FROM a
        JOIN b ON a.fecha BETWEEN b.desde AND b.hasta /* allow-join-no-pk "rango temporal" new-pk a.id, b.id */
    `, rangeCatalog);
    assert.deepEqual(allowNoPkCombined, {valid: true, resultPk: ['a.id', 'b.id']});

    const allowNoPkAdjacentAndPropagated = validateSql(`
        SELECT *
        FROM a
        JOIN b /* allow-join-no-pk "rango" */ /* new-pk a.id, b.id */ ON a.fecha BETWEEN b.desde AND b.hasta
        JOIN c ON c.a_id = a.id AND c.b_id = b.id
    `, rangeCatalog);
    assert.deepEqual(allowNoPkAdjacentAndPropagated, {valid: true, resultPk: ['c.c_id']});

    const allowNoPkMissingNewPk = validateSql(`
        SELECT *
        FROM a
        JOIN b ON a.fecha BETWEEN b.desde AND b.hasta /* allow-join-no-pk "sin nueva pk" */
    `, rangeCatalog);
    assert.equal(allowNoPkMissingNewPk.valid, false);
    assert.equal(allowNoPkMissingNewPk.errors[0].rule, 'missing-new-pk');

    const newPkOverride = validateSql(`
        SELECT *
        FROM empleados e
        CROSS JOIN trimestres t /* allow-cross-join "override" new-pk e.legajo, t.trimestre */
    `, hrCatalog);
    assert.deepEqual(newPkOverride, {valid: true, resultPk: ['e.legajo', 't.trimestre']});

    const commentBeforeJoin = validateSql(`
        SELECT *
        FROM a
        /* allow-join-no-pk "antes del join" new-pk a.id, b.id */
        JOIN b ON a.x = b.x
    `, rangeCatalog);
    assert.deepEqual(commentBeforeJoin, {valid: true, resultPk: ['a.id', 'b.id']});
});

test('directive comments stay scoped to their own JOIN and respect UTF-8 byte offsets with Spanish accents', () => {
    const rangeCatalog = {
        public: {
            a: {pk: ['año'], uniques: []},
            b: {pk: ['id'], uniques: []},
            c: {pk: ['id'], uniques: []},
        },
    };

    const firstAllowedSecondNot = validateSql(`
        SELECT 'ñandú ñandú áéíóú ü' AS "descripción"
        FROM a
        JOIN b ON a.x = b.x /* allow-join-no-pk "rango años" new-pk a."año", b.id */
        JOIN c ON a.y = c.y
    `, rangeCatalog);
    assert.equal(firstAllowedSecondNot.valid, false);
    assert.equal(firstAllowedSecondNot.errors.length, 1);
    assert.equal(firstAllowedSecondNot.errors[0].rule, 'join-no-pk');

    const secondAllowedFirstNot = validateSql(`
        SELECT 'ñandú ñandú áéíóú ü' AS "descripción"
        FROM a
        JOIN b ON a.x = b.x
        JOIN c ON a.y = c.y /* allow-join-no-pk "segundo join" new-pk a."año", c.id */
    `, rangeCatalog);
    assert.equal(secondAllowedFirstNot.valid, false);
    assert.equal(secondAllowedFirstNot.errors.length, 1);
    assert.equal(secondAllowedFirstNot.errors[0].rule, 'join-no-pk');

    const utf8BothAllowed = validateSql(`
        SELECT 'ñandú ñandú ¡Hola! ¿Cómo estás?' AS "descripción", a."año"
        FROM a
        JOIN b ON a.fecha BETWEEN b.desde AND b.hasta /* allow-join-no-pk "rango años" new-pk a."año", b.id */
        CROSS JOIN c /* allow-cross-join "combinación ñandú" */
    `, rangeCatalog);
    assert.deepEqual(utf8BothAllowed, {valid: true, resultPk: ['a.año', 'b.id', 'c.id']});
});

test('validateSql enforces trigger-name-mismatch and allow-trigger-name-mismatch', () => {
    assert.deepEqual(
        validateSql('CREATE TRIGGER foo BEFORE INSERT ON a FOR EACH ROW EXECUTE FUNCTION foo()', hrCatalog),
        {valid: true, resultPk: []},
    );
    const mismatch = validateSql(
        'CREATE TRIGGER foo BEFORE INSERT ON a FOR EACH ROW EXECUTE FUNCTION bar()',
        hrCatalog,
    );
    assert.equal(mismatch.valid, false);
    assert.equal(mismatch.errors[0].rule, 'trigger-name-mismatch');

    const allowed = validateSql(
        'CREATE TRIGGER foo BEFORE INSERT ON a FOR EACH ROW EXECUTE FUNCTION bar() /* allow-trigger-name-mismatch "compatibilidad" */',
        hrCatalog,
    );
    assert.deepEqual(allowed, {valid: true, resultPk: []});
});

test('validateSql traverses CTEs, derived CTE/subquery PKs, SubLinks, LATERAL functions, and set operations', () => {
    const badJoinInCte = validateSql(`
        WITH bad AS (
            SELECT e.empleado FROM empleados e JOIN pedidos p ON e.depto = p.depto
        )
        SELECT * FROM bad
    `, hrCatalog);
    assert.equal(badJoinInCte.valid, false);
    assert.equal(badJoinInCte.errors[0].rule, 'join-no-pk');

    const cteGroupByPk = validateSql(`
        WITH conteo AS (
            SELECT empleado, count(*) AS total
            FROM asignaciones
            GROUP BY empleado
        )
        SELECT p.pedido, c.total
        FROM pedidos p
        JOIN conteo c ON c.empleado = p.empleado
    `, hrCatalog);
    assert.deepEqual(cteGroupByPk, {valid: true, resultPk: ['p.pedido']});

    const cteProjectedPk = validateSql(`
        WITH emp_activos AS (
            SELECT empleado AS emp_id, legajo FROM empleados
        )
        SELECT p.pedido
        FROM pedidos p
        JOIN emp_activos e ON e.emp_id = p.empleado
    `, hrCatalog);
    assert.deepEqual(cteProjectedPk, {valid: true, resultPk: ['p.pedido']});

    const badSubqueryInFrom = validateSql(`
        SELECT *
        FROM (SELECT e.empleado FROM empleados e JOIN pedidos p ON e.depto = p.depto) sub
    `, hrCatalog);
    assert.equal(badSubqueryInFrom.valid, false);
    assert.equal(badSubqueryInFrom.errors[0].rule, 'join-no-pk');

    const badSubLinkInWhere = validateSql(`
        SELECT *
        FROM empleados e
        WHERE EXISTS (SELECT 1 FROM pedidos p JOIN cliente c ON p.zona = c.zona)
    `, hrCatalog);
    assert.equal(badSubLinkInWhere.valid, false);
    assert.equal(badSubLinkInWhere.errors[0].rule, 'join-no-pk');

    const innerAllowDoesNotLeak = validateSql(`
        SELECT *
        FROM empleados e
        JOIN (
            SELECT x.empleado FROM empleados x CROSS JOIN trimestres t /* allow-cross-join "inner" */
        ) sub ON sub.empleado = e.depto
    `, hrCatalog);
    assert.equal(innerAllowDoesNotLeak.valid, false);
    assert.equal(innerAllowDoesNotLeak.errors.length, 1);
    assert.equal(innerAllowDoesNotLeak.errors[0].rule, 'join-no-pk');

    const scheduleCatalog = {
        ssot: {
            salas: {pk: ['sede', 'sala'], uniques: []},
            franjas_ocupadas: {pk: ['sede', 'sala', 'fecha', 'hora'], uniques: []},
        },
    };
    const lateralCrossNoAllow = validateSql(`
        SELECT s.sede, s.sala, gs.hora
        FROM ssot.salas s
        CROSS JOIN LATERAL generate_series(1, 4) AS gs(hora)
        LEFT JOIN ssot.franjas_ocupadas f
            ON f.sede = s.sede AND f.sala = s.sala AND f.fecha = $1 AND f.hora = gs.hora
    `, scheduleCatalog, {defaultSchema: 'ssot'});
    assert.equal(lateralCrossNoAllow.valid, false);
    assert.equal(lateralCrossNoAllow.errors[0].rule, 'cross-join');

    const lateralCrossAllowed = validateSql(`
        SELECT s.sede, s.sala, gs.hora
        FROM ssot.salas s
        CROSS JOIN LATERAL generate_series(1, 4) AS gs(hora) /* allow-cross-join "generar franjas" new-pk s.sede, s.sala, gs.hora */
        LEFT JOIN ssot.franjas_ocupadas f
            ON f.sede = s.sede AND f.sala = s.sala AND f.fecha = $1 AND f.hora = gs.hora
    `, scheduleCatalog, {defaultSchema: 'ssot'});
    assert.deepEqual(lateralCrossAllowed, {valid: true, resultPk: ['s.sede', 's.sala', 'gs.hora']});

    const badUnionBranch = validateSql(`
        SELECT e.empleado FROM empleados e
        UNION ALL
        SELECT p.empleado FROM pedidos p JOIN cliente c ON p.zona = c.zona
    `, hrCatalog);
    assert.equal(badUnionBranch.valid, false);
    assert.equal(badUnionBranch.errors[0].rule, 'join-no-pk');
});

test('validateSql validates INSERT, UPDATE ... FROM, DELETE ... USING, and implicit comma joins', () => {
    const badInsertSelect = validateSql(
        'INSERT INTO pedidos SELECT p.* FROM pedidos p JOIN cliente c ON p.zona = c.zona',
        hrCatalog,
    );
    assert.equal(badInsertSelect.valid, false);
    assert.equal(badInsertSelect.errors[0].rule, 'join-no-pk');

    const goodInsertSelect = validateSql(
        'INSERT INTO pedidos SELECT p.* FROM pedidos p JOIN cliente c ON c.cliente = p.cliente',
        hrCatalog,
    );
    assert.equal(goodInsertSelect.valid, true);

    const goodUpdateFrom = validateSql(
        'UPDATE empleados SET depto = p.depto FROM pedidos p WHERE empleados.empleado = p.empleado',
        hrCatalog,
    );
    assert.equal(goodUpdateFrom.valid, true);

    const badUpdateFrom = validateSql(
        'UPDATE empleados SET nombre = p.nombre FROM pedidos p WHERE empleados.depto = p.depto',
        hrCatalog,
    );
    assert.equal(badUpdateFrom.valid, false);
    assert.equal(badUpdateFrom.errors[0].rule, 'join-no-pk');

    const allowedUpdateFrom = validateSql(
        'UPDATE empleados SET nombre = p.nombre FROM pedidos p /* allow-join-no-pk "masivo" new-pk empleados.empleado */ WHERE empleados.depto = p.depto',
        hrCatalog,
    );
    assert.equal(allowedUpdateFrom.valid, true);

    const goodDeleteUsing = validateSql(
        'DELETE FROM pedidos USING empleados e WHERE pedidos.empleado = e.empleado',
        hrCatalog,
    );
    assert.equal(goodDeleteUsing.valid, true);

    const badDeleteUsing = validateSql(
        'DELETE FROM pedidos USING empleados e WHERE pedidos.depto = e.depto',
        hrCatalog,
    );
    assert.equal(badDeleteUsing.valid, false);
    assert.equal(badDeleteUsing.errors[0].rule, 'join-no-pk');

    const goodCommaJoin = validateSql(
        'SELECT * FROM empleados e, pedidos p WHERE e.empleado = p.empleado',
        hrCatalog,
    );
    assert.deepEqual(goodCommaJoin, {valid: true, resultPk: ['p.pedido']});

    const badCommaCross = validateSql(
        'SELECT * FROM empleados e, trimestres t',
        hrCatalog,
    );
    assert.equal(badCommaCross.valid, false);
    assert.equal(badCommaCross.errors[0].rule, 'cross-join');

    const allowedCommaCross = validateSql(
        'SELECT * FROM empleados e, trimestres t /* allow-cross-join "pares" */',
        hrCatalog,
    );
    assert.deepEqual(allowedCommaCross, {valid: true, resultPk: ['e.empleado', 't.trimestre']});
});

test('validateSql accepts real ssot2026 entity-query CTE and dependencyBlockers JOIN queries', () => {
    const ssotCatalog = catalogFromSystem(exampleSystem);

    const entityQuerySql = `
        WITH stats AS (
            SELECT count(*)::int AS total,
                   count(*) FILTER (WHERE "cod_dep" IS NOT DISTINCT FROM $1 AND (strpos(lower("materia"::text), lower($2)) > 0))::int AS matched
            FROM "ssot"."materias"
        ),
        position AS (
            SELECT total, matched, LEAST($3::int, GREATEST(1, ceil(matched::numeric / 10)::int)) AS page
            FROM stats
        ),
        selected AS (
            SELECT "cod_mat", "cod_dep", "materia", "plan", "obligatoria", xmin::text AS "__version"
            FROM "ssot"."materias"
            WHERE (SELECT total <= 200 FROM stats) OR ("cod_dep" IS NOT DISTINCT FROM $1)
            ORDER BY "cod_mat" COLLATE "C" asc NULLS LAST, "cod_dep" COLLATE "C" asc NULLS LAST
            LIMIT (SELECT CASE WHEN total <= 200 THEN 200 ELSE 10 END FROM stats)
            OFFSET (SELECT CASE WHEN total <= 200 THEN 0 ELSE (page - 1) * 10 END FROM position)
        )
        SELECT total, matched, page,
               COALESCE((SELECT json_agg(to_jsonb(selected) - '__version') FROM selected), '[]') AS rows,
               COALESCE((SELECT json_agg("__version") FROM selected), '[]') AS versions
        FROM position
    `;
    assert.equal(validateSql(entityQuerySql, ssotCatalog, {defaultSchema: 'ssot'}).valid, true);

    const dependencyBlockersSql = `
        WITH matching AS (
            SELECT DISTINCT dependent."legajo", dependent."cod_mat", dependent."cod_dep", dependent."año", dependent."cuatrimestre"
            FROM "ssot"."enrolamientos" AS dependent
            JOIN "ssot"."materias" AS target
              ON dependent."cod_mat" = target."cod_mat" AND dependent."cod_dep" = target."cod_dep"
            WHERE (target."cod_mat" = $1 AND target."cod_dep" = $2)
        )
        SELECT (SELECT count(*)::int FROM matching) AS count,
               COALESCE((SELECT json_agg(to_jsonb(sample)) FROM (
                   SELECT * FROM matching ORDER BY "legajo", "cod_mat", "cod_dep", "año", "cuatrimestre" LIMIT 10
               ) AS sample), '[]'::json) AS keys
    `;
    assert.equal(validateSql(dependencyBlockersSql, ssotCatalog, {defaultSchema: 'ssot'}).valid, true);
});

test('createValidatedPool and createSqlValidator block invalid SQL before reaching the database on both pool and client', async () => {
    const validator = createSqlValidator(exampleSystem);
    assert.deepEqual(
        assertValidSql(
            'SELECT * FROM ssot.departamentos d JOIN ssot.pabellones p ON p.pab = d.pabellon',
            validator.catalog,
            {defaultSchema: 'ssot'},
        ),
        ['d.cod_dep'],
    );
    assert.throws(
        () => validator.assertValid('SELECT * FROM ssot.materias m JOIN ssot.departamentos d ON m.materia = d.departamento'),
        error => error instanceof SqlValidationFailure
            && error.errors.length === 1
            && error.errors[0].rule === 'join-no-pk',
    );

    const executed = [];
    let released = false;
    const rawClient = {
        async query(input, values) {
            executed.push({via: 'client', input, values});
            return {rows: [{ok: true}], rowCount: 1};
        },
        release() { released = true; },
    };
    const rawPool = {
        async query(input, values) {
            executed.push({via: 'pool', input, values});
            return {rows: [{ok: true}], rowCount: 1};
        },
        async connect() {
            return rawClient;
        },
    };

    const validatedPool = createValidatedPool(exampleSystem, rawPool);
    assert.equal(createValidatedPool(exampleSystem, validatedPool), validatedPool);

    // Invalid string query on pool never touches rawPool
    await assert.rejects(
        validatedPool.query('SELECT * FROM ssot.materias m JOIN ssot.departamentos d ON m.materia = d.departamento'),
        error => error instanceof SqlValidationFailure && error.errors[0].rule === 'join-no-pk',
    );
    // Invalid QueryConfig object never touches rawPool
    await assert.rejects(
        validatedPool.query({text: 'SELECT * FROM ssot.materias CROSS JOIN ssot.planes'}),
        error => error instanceof SqlValidationFailure && error.errors[0].rule === 'cross-join',
    );
    assert.equal(executed.length, 0);

    // Valid query on pool executes
    const okPool = await validatedPool.query(
        'SELECT * FROM ssot.materias m JOIN ssot.departamentos d ON d.cod_dep = m.cod_dep WHERE m.cod_mat = $1',
        ['ALG'],
    );
    assert.deepEqual(okPool.rows, [{ok: true}]);
    assert.equal(executed.length, 1);

    // Valid & invalid queries on checked-out client
    const client = await validatedPool.connect();
    await assert.rejects(
        client.query('SELECT * FROM ssot.enrolamientos e JOIN ssot.materias m ON e.cod_mat = m.cod_mat'),
        error => error instanceof SqlValidationFailure && error.errors[0].rule === 'join-no-pk',
    );
    assert.equal(executed.length, 1);

    await client.query(
        'SELECT * FROM ssot.enrolamientos e JOIN ssot.materias m ON e.cod_mat = m.cod_mat /* allow-join-no-pk "parcial" new-pk e.legajo, e.cod_mat, e.cod_dep, e."año", e.cuatrimestre, m.cod_dep */',
    );
    assert.equal(executed.length, 2);
    client.release();
    assert.equal(released, true);
});

test('createApp wires SQL validation into extraRoutes so procedures reject bad JOINs before hitting DB', async t => {
    const executed = [];
    const user = {id: 'u-1', usuario: 'tester', version_sesion: 'v-1'};
    const rawPool = {
        async query(sql, values) {
            executed.push({sql, values});
            if (sql.includes('FROM "ssot"."usuarios"')) return {rows: [user], rowCount: 1};
            return {rows: [{cod_mat: 'ALG'}], rowCount: 1};
        },
        async connect() {
            throw new Error('Unexpected connect');
        },
    };

    const caughtErrors = [];
    const {app, auth} = createApp(exampleSystem, {
        pool: rawPool,
        jwtSecret: 'sql-validator-test-secret-with-at-least-32-bytes',
        extraRoutes: (expressApp, db, authentication) => {
            const router = express.Router();
            router.get('/bad-join', authentication.requireUser, async (_req, res) => {
                try {
                    await db.query('SELECT * FROM ssot.materias m JOIN ssot.planes p ON m.materia = p.descripcion');
                    res.json({ok: true});
                } catch (error) {
                    caughtErrors.push(error);
                    throw error;
                }
            });
            router.get('/good-join', authentication.requireUser, async (_req, res) => {
                const {rows} = await db.query('SELECT m.cod_mat FROM ssot.materias m JOIN ssot.planes p ON p.plan = m.plan');
                res.json({rows});
            });
            expressApp.use('/api/procedimientos', router);
        },
    });
    const server = await new Promise(resolve => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const {token} = await auth.issueToken(user);
    const headers = {Authorization: `Bearer ${token}`};

    const badRes = await fetch(`${base}/api/procedimientos/bad-join`, {headers});
    assert.equal(badRes.status, 500);
    assert.equal(caughtErrors.length, 1);
    assert.ok(caughtErrors[0] instanceof SqlValidationFailure);
    assert.equal(caughtErrors[0].errors[0].rule, 'join-no-pk');
    // Only the auth lookup ran; the bad JOIN never reached rawPool!
    assert.equal(executed.length, 1);

    const goodRes = await fetch(`${base}/api/procedimientos/good-join`, {headers});
    assert.equal(goodRes.status, 200);
    assert.deepEqual(await goodRes.json(), {rows: [{cod_mat: 'ALG'}]});
    assert.equal(executed.length, 3); // +1 auth lookup, +1 good join
});
