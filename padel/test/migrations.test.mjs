import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyMigrations,
    assessDatabase,
    createPostgresScratch,
    decodeSqlSsot,
    migrationDirectory,
    migrationStatus,
    readCatalogState,
    readStoredCatalog,
    verifyMigrationFiles,
} from '@system-definition/postgres-migrations';
import {databaseSettings} from '../dist/database.js';
import {ssot, sqlMapping} from '../dist/system.js';

const value = result => {
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    return result.value;
};

const EXPECTED_TABLES = [
    'administradores',
    'bloques_reservados',
    'canchas',
    'clubes',
    'encargados_club',
    'horarios',
    'localidades',
    'partida_jugadores',
    'partidas',
    'provincias',
    'reservas',
    'usuarios',
];

const EXPECTED_PKS = {
    provincias: ['provincia'],
    localidades: ['provincia', 'localidad'],
    clubes: ['club'],
    canchas: ['club', 'cancha'],
    horarios: ['club', 'dia_semana'],
    usuarios: ['id'],
    administradores: ['usuario'],
    encargados_club: ['club', 'usuario'],
    reservas: ['club', 'cancha', 'fecha', 'hora_inicio'],
    bloques_reservados: ['club', 'cancha', 'fecha', 'hora'],
    partidas: ['club', 'cancha', 'fecha', 'hora_inicio'],
    partida_jugadores: ['club', 'cancha', 'fecha', 'hora_inicio', 'usuario'],
};

const EXPECTED_FKS = {
    localidades: [
        {columns: ['provincia'], target: 'provincias', targetColumns: ['provincia']},
    ],
    clubes: [
        {columns: ['provincia', 'localidad'], target: 'localidades', targetColumns: ['provincia', 'localidad']},
    ],
    canchas: [
        {columns: ['club'], target: 'clubes', targetColumns: ['club']},
    ],
    horarios: [
        {columns: ['club'], target: 'clubes', targetColumns: ['club']},
    ],
    administradores: [
        {columns: ['usuario'], target: 'usuarios', targetColumns: ['usuario']},
    ],
    encargados_club: [
        {columns: ['club'], target: 'clubes', targetColumns: ['club']},
        {columns: ['usuario'], target: 'usuarios', targetColumns: ['usuario']},
    ],
    reservas: [
        {columns: ['club', 'cancha'], target: 'canchas', targetColumns: ['club', 'cancha']},
        {columns: ['titular'], target: 'usuarios', targetColumns: ['usuario']},
    ],
    bloques_reservados: [
        {columns: ['club', 'cancha', 'fecha', 'hora_inicio'], target: 'reservas', targetColumns: ['club', 'cancha', 'fecha', 'hora_inicio']},
    ],
    partidas: [
        {columns: ['club', 'cancha', 'fecha', 'hora_inicio'], target: 'reservas', targetColumns: ['club', 'cancha', 'fecha', 'hora_inicio']},
    ],
    partida_jugadores: [
        {columns: ['club', 'cancha', 'fecha', 'hora_inicio'], target: 'partidas', targetColumns: ['club', 'cancha', 'fecha', 'hora_inicio']},
        {columns: ['usuario'], target: 'usuarios', targetColumns: ['usuario']},
    ],
};

test('migration artifacts verify cleanly and apply from scratch creating all 12 spec entities with PKs, UKs, FKs and types', async () => {
    const root = 'migrations';
    const catalog = value(await readStoredCatalog(root));
    assert.ok(catalog.migrations.length >= 1, 'Expected at least one committed migration');
    for (let index = 0; index < catalog.releases.length; index++) {
        value(await readCatalogState(root, catalog, index));
    }
    for (const published of catalog.migrations) {
        value(await verifyMigrationFiles(migrationDirectory(root, published), published));
    }

    const {schema} = databaseSettings.database;
    const scratch = createPostgresScratch({...databaseSettings.database, ...databaseSettings.initialUser}, []);
    const handle = value(await scratch.create('clean-target'));
    try {
        const scratchSettings = {
            ...databaseSettings,
            database: {...databaseSettings.database, database: handle.id},
            appUser: {
                ...databaseSettings.appUser,
                ...(databaseSettings.appUser.connectionString
                    ? {connectionString: Object.assign(new URL(databaseSettings.appUser.connectionString), {pathname: `/${handle.id}`}).toString()}
                    : {}),
            },
        };

        const firstApply = value(await applyMigrations(root, catalog, scratchSettings));
        assert.ok(firstApply.migrations.length >= 1);
        assert.ok(firstApply.migrations.every(entry => entry.applied));

        // Idempotent second apply.
        const secondApply = value(await applyMigrations(root, catalog, scratchSettings));
        assert.deepEqual(secondApply.migrations, firstApply.migrations);

        // Status & SSOT assessment match 100% with zero drift.
        const status = value(await migrationStatus(root, catalog, scratchSettings));
        assert.ok(status.migrations.every(entry => entry.applied));
        const system = value(decodeSqlSsot(ssot, sqlMapping));
        assert.deepEqual(value(await assessDatabase(system, scratchSettings)), {equal: true, differences: []});

        // Verify all 12 tables exist in schema ssot.
        const tablesResult = await handle.session.query(
            `SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = $1 ORDER BY tablename`,
            [schema],
        );
        assert.deepEqual(tablesResult.rows.map(row => row.tablename), EXPECTED_TABLES);

        // Verify exact primary key columns (preserving order) for every table.
        const pkResult = await handle.session.query(
            `SELECT c.relname AS table_name,
                    json_agg(a.attname::text ORDER BY k.ord) AS pk_columns
             FROM pg_constraint con
             JOIN pg_class c ON c.oid = con.conrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
             WHERE n.nspname = $1 AND con.contype = 'p'
             GROUP BY c.relname`,
            [schema],
        );
        const actualPks = Object.fromEntries(pkResult.rows.map(row => [row.table_name, row.pk_columns]));
        assert.deepEqual(actualPks, EXPECTED_PKS);

        // Verify usuarios has UNIQUE(usuario).
        const ukResult = await handle.session.query(
            `SELECT c.relname AS table_name,
                    json_agg(a.attname::text ORDER BY k.ord) AS uk_columns
             FROM pg_constraint con
             JOIN pg_class c ON c.oid = con.conrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
             WHERE n.nspname = $1 AND con.contype = 'u'
             GROUP BY c.relname, con.conname`,
            [schema],
        );
        assert.deepEqual(ukResult.rows, [{table_name: 'usuarios', uk_columns: ['usuario']}]);

        // Verify all foreign keys and their exact column mappings.
        const fkResult = await handle.session.query(
            `SELECT src.relname AS table_name,
                    dst.relname AS target_table,
                    json_agg(sa.attname::text ORDER BY k.ord) AS columns,
                    json_agg(da.attname::text ORDER BY k.ord) AS target_columns
             FROM pg_constraint con
             JOIN pg_class src ON src.oid = con.conrelid
             JOIN pg_namespace sn ON sn.oid = src.relnamespace
             JOIN pg_class dst ON dst.oid = con.confrelid
             JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, dst_attnum, ord) ON true
             JOIN pg_attribute sa ON sa.attrelid = src.oid AND sa.attnum = k.src_attnum
             JOIN pg_attribute da ON da.attrelid = dst.oid AND da.attnum = k.dst_attnum
             WHERE sn.nspname = $1 AND con.contype = 'f'
             GROUP BY src.relname, dst.relname, con.conname
             ORDER BY src.relname, dst.relname, con.conname`,
            [schema],
        );
        const actualFks = {};
        for (const row of fkResult.rows) {
            actualFks[row.table_name] ??= [];
            actualFks[row.table_name].push({
                columns: row.columns,
                target: row.target_table,
                targetColumns: row.target_columns,
            });
        }
        const normalizeFks = map => Object.fromEntries(
            Object.entries(map).map(([table, list]) => [
                table,
                list.map(fk => ({
                    target: fk.target,
                    pairs: fk.columns.map((col, i) => [col, fk.targetColumns[i]]).sort((a, b) => a[0].localeCompare(b[0])),
                })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
            ]),
        );
        assert.deepEqual(normalizeFks(actualFks), normalizeFks(EXPECTED_FKS));

        // Verify fecha maps to SQL date, hora_bloque maps to SQL time, and only reservas.a_nombre_de is nullable.
        const colsResult = await handle.session.query(
            `SELECT table_name, column_name, data_type, is_nullable
             FROM information_schema.columns
             WHERE table_schema = $1`,
            [schema],
        );
        const byKey = new Map(colsResult.rows.map(r => [`${r.table_name}.${r.column_name}`, r]));
        assert.equal(byKey.get('reservas.fecha')?.data_type, 'date');
        assert.equal(byKey.get('bloques_reservados.fecha')?.data_type, 'date');
        assert.equal(byKey.get('partidas.fecha')?.data_type, 'date');
        assert.equal(byKey.get('partida_jugadores.fecha')?.data_type, 'date');
        for (const col of [
            'horarios.apertura',
            'horarios.cierre',
            'reservas.hora_inicio',
            'bloques_reservados.hora',
            'bloques_reservados.hora_inicio',
            'partidas.hora_inicio',
            'partida_jugadores.hora_inicio',
        ]) {
            assert.equal(byKey.get(col)?.data_type, 'time without time zone', col);
        }
        const nullableCols = colsResult.rows
            .filter(r => r.is_nullable === 'YES')
            .map(r => `${r.table_name}.${r.column_name}`);
        assert.deepEqual(nullableCols, ['reservas.a_nombre_de']);
    } finally {
        value(await scratch.destroy(handle));
    }
});
