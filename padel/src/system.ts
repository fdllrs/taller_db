import {fileURLToPath} from 'node:url';
import {
    captureSystemSnapshot,
    completeCoreField,
    defineEntities,
    defineEntity,
    defineRecord,
    defineTypes,
    extractPk,
    mergePk,
    withRecords,
    withValidators,
    type Problem,
    type SqlTypeMapping,
} from 'system-definition';
import {
    createMigrationAuthoring,
    defineAppSystem,
    type AppFieldDef,
} from 'ssot2026';
import {
    padelFromSql,
    padelInputConstraints,
    padelSqlMapping,
    padelTypeBehaviours,
    padelTypeDefs,
} from './types.js';

export const PADEL_TIMEZONE = 'America/Argentina/Buenos_Aires';
export const migrationAuthoring = createMigrationAuthoring(
    fileURLToPath(new URL('../migrations/resources/', import.meta.url)),
);

type PadelFieldDef = AppFieldDef<typeof padelTypeDefs>;

const padelTypes = defineTypes({
    types: padelTypeDefs,
    behaviours: padelTypeBehaviours,
    completeField: (fieldDef: PadelFieldDef, name: string) => {
        const inputType = fieldDef.inputType ?? fieldDef.type;
        return {
            ...completeCoreField(fieldDef, name),
            isName: fieldDef.isName ?? false,
            inComboBox: fieldDef.inComboBox ?? false,
            label: fieldDef.label ?? name.replace(/_/g, ' '),
            description: fieldDef.description ?? '',
            maxLength: fieldDef.maxLength ?? 100,
            readable: fieldDef.readable ?? true,
            visible: fieldDef.visible ?? true,
            writable: fieldDef.writable ?? true,
            inputName: fieldDef.inputName ?? name,
            inputType,
            inputConstraints: padelInputConstraints[inputType],
            transform: fieldDef.transform ?? null,
            onCreate: fieldDef.onCreate ?? null,
            onUpdate: fieldDef.onUpdate ?? null,
            onPasswordChange: fieldDef.onPasswordChange ?? null,
        };
    },
});

function validarDiaSemana(horario: {dia_semana?: number | null}): Problem[] {
    if (horario.dia_semana != null && (horario.dia_semana < 1 || horario.dia_semana > 7)) {
        return [{
            field: 'dia_semana',
            messageKey: 'El día de la semana debe estar entre 1 (lunes) y 7 (domingo).',
            severity: 'blocking',
            details: {},
        }];
    }
    return [];
}

function validarNombreNoVacio(row: {nombre?: string | null}): Problem[] {
    if (typeof row.nombre === 'string' && row.nombre.trim().length === 0) {
        return [{
            field: 'nombre',
            messageKey: 'El nombre no puede estar vacío.',
            severity: 'blocking',
            details: {},
        }];
    }
    return [];
}

function validarHorario(horario: {
    dia_semana?: number | null;
    apertura?: string | null;
    cierre?: string | null;
}): Problem[] {
    const problems: Problem[] = [...validarDiaSemana(horario)];
    if (horario.apertura != null && horario.cierre != null && horario.cierre <= horario.apertura) {
        problems.push({
            field: 'cierre',
            messageKey: 'El cierre debe ser posterior a la apertura.',
            severity: 'blocking',
            details: {},
        } satisfies Problem);
    }
    return problems;
}

const baseContext = withValidators(padelTypes, {validarHorario, validarDiaSemana, validarNombreNoVacio});

// Stage 1: root entities (provincias, usuarios).
const provincia = defineRecord(baseContext, {
    provincia: {type: 'text', label: 'Provincia', nullable: false},
    nombre: {type: 'text', label: 'Nombre', nullable: false, isName: true, inComboBox: true},
});

const usuario = defineRecord(baseContext, {
    id: {type: 'text', nullable: false, writable: false as const, visible: false as const, onCreate: 'uuid' as const},
    usuario: {type: 'text', label: 'Usuario', nullable: false, isName: true, inComboBox: true, transform: 'username' as const},
    contrasena_hash: {
        type: 'text',
        nullable: false,
        label: 'Contraseña',
        readable: false as const,
        inputName: 'contrasena' as const,
        inputType: 'password' as const,
        transform: 'password' as const,
    },
    recuperacion_hashes: {
        type: 'text',
        nullable: false,
        readable: false as const,
        writable: false as const,
        onCreate: 'empty-array' as const,
        onPasswordChange: 'empty-array' as const,
    },
    version_sesion: {
        type: 'text',
        nullable: false,
        readable: false as const,
        writable: false as const,
        onCreate: 'uuid' as const,
        onUpdate: 'uuid' as const,
    },
});

const stage1 = withRecords(baseContext, {provincia, usuario});

const provincias = defineEntity(stage1, {
    name: 'provincias',
    record: 'provincia',
    pk: ['provincia'],
});

export const authenticationEntity = 'usuarios';
const usuarios = defineEntity(stage1, {
    name: authenticationEntity,
    record: 'usuario',
    pk: ['id'],
    uks: {usuario_unico: ['usuario']},
});

// Stage 2: localidades, administradores.
const localidad = defineRecord(stage1, {
    ...extractPk(provincias),
    localidad: {type: 'text', label: 'Localidad', nullable: false},
    nombre: {type: 'text', label: 'Nombre', nullable: false, isName: true, inComboBox: true},
});

const administrador = defineRecord(stage1, {
    usuario: {type: 'text', label: 'Usuario', nullable: false},
});

const stage2 = withRecords(stage1, {localidad, administrador});

const localidades = defineEntity(stage2, {
    name: 'localidades',
    record: 'localidad',
    pk: mergePk(provincias.pk, ['localidad']),
    fks: {provincia: {entity: 'provincias', fields: ['provincia']}},
});

const administradores = defineEntity(stage2, {
    name: 'administradores',
    record: 'administrador',
    pk: ['usuario'],
    fks: {usuario: {entity: 'usuarios', fields: ['usuario']}},
});

// Stage 3: clubes.
const club = defineRecord(stage2, {
    club: {type: 'text', label: 'Club', nullable: false},
    nombre: {type: 'text', label: 'Nombre', nullable: false, isName: true, inComboBox: true},
    ...extractPk(localidades),
});

const stage3 = withRecords(stage2, {club});

const clubes = defineEntity(stage3, {
    name: 'clubes',
    record: 'club',
    pk: ['club'],
    fks: {localidad: {entity: 'localidades', fields: ['provincia', 'localidad']}},
});

// Stage 4: canchas, horarios, encargados_club.
const cancha = defineRecord(stage3, {
    ...extractPk(clubes),
    cancha: {type: 'posInteger', label: 'Cancha', nullable: false},
    nombre: {type: 'text', label: 'Nombre', nullable: false, isName: true, inComboBox: true},
});

const horario = defineRecord(stage3, {
    ...extractPk(clubes),
    dia_semana: {type: 'posInteger', label: 'Día de la semana', nullable: false},
    apertura: {type: 'hora_bloque', label: 'Apertura', nullable: false},
    cierre: {type: 'hora_bloque', label: 'Cierre', nullable: false},
});

const encargado_club = defineRecord(stage3, {
    ...extractPk(clubes),
    usuario: {type: 'text', label: 'Usuario', nullable: false},
});

const stage4 = withRecords(stage3, {cancha, horario, encargado_club});

const canchas = defineEntity(stage4, {
    name: 'canchas',
    record: 'cancha',
    pk: mergePk(clubes.pk, ['cancha']),
    fks: {club: {entity: 'clubes', fields: ['club']}},
});

const horarios = defineEntity(stage4, {
    name: 'horarios',
    record: 'horario',
    pk: mergePk(clubes.pk, ['dia_semana']),
    fks: {club: {entity: 'clubes', fields: ['club']}},
    validators: ['validarHorario'],
});

const encargados_club = defineEntity(stage4, {
    name: 'encargados_club',
    record: 'encargado_club',
    pk: mergePk(clubes.pk, ['usuario']),
    fks: {
        club: {entity: 'clubes', fields: ['club']},
        usuario: {entity: 'usuarios', fields: ['usuario']},
    },
});

// Stage 5: reservas.
const reserva = defineRecord(stage4, {
    ...extractPk(canchas),
    fecha: {type: 'fecha', label: 'Fecha', nullable: false},
    hora_inicio: {type: 'hora_bloque', label: 'Hora de inicio', nullable: false},
    titular: {type: 'text', label: 'Titular', nullable: false},
    a_nombre_de: {type: 'text', label: 'A nombre de', nullable: true},
});

const stage5 = withRecords(stage4, {reserva});

const reservas = defineEntity(stage5, {
    name: 'reservas',
    record: 'reserva',
    pk: mergePk(canchas.pk, ['fecha', 'hora_inicio']),
    fks: {
        cancha: {entity: 'canchas', fields: ['club', 'cancha']},
        titular: {entity: 'usuarios', fields: {titular: 'usuario'}},
    },
});

// Stage 6: bloques_reservados, partidas.
const bloque_reservado = defineRecord(stage5, {
    ...extractPk(canchas),
    fecha: {type: 'fecha', label: 'Fecha', nullable: false},
    hora: {type: 'hora_bloque', label: 'Hora', nullable: false},
    hora_inicio: {type: 'hora_bloque', label: 'Hora de inicio', nullable: false},
});

const partida = defineRecord(stage5, {
    ...extractPk(reservas),
});

const stage6 = withRecords(stage5, {bloque_reservado, partida});

const bloques_reservados = defineEntity(stage6, {
    name: 'bloques_reservados',
    record: 'bloque_reservado',
    pk: mergePk(canchas.pk, ['fecha', 'hora']),
    fks: {
        reserva: {entity: 'reservas', fields: ['club', 'cancha', 'fecha', 'hora_inicio']},
    },
});

const partidas = defineEntity(stage6, {
    name: 'partidas',
    record: 'partida',
    pk: reservas.pk,
    fks: {
        reserva: {entity: 'reservas', fields: ['club', 'cancha', 'fecha', 'hora_inicio']},
    },
});

// Stage 7: partida_jugadores.
const partida_jugador = defineRecord(stage6, {
    ...extractPk(partidas),
    usuario: {type: 'text', label: 'Usuario', nullable: false},
    orden: {type: 'posInteger', label: 'Orden', nullable: false},
});

export const padelContext = withRecords(stage6, {partida_jugador});

const partida_jugadores = defineEntity(padelContext, {
    name: 'partida_jugadores',
    record: 'partida_jugador',
    pk: mergePk(partidas.pk, ['usuario']),
    fks: {
        partida: {entity: 'partidas', fields: ['club', 'cancha', 'fecha', 'hora_inicio']},
        usuario: {entity: 'usuarios', fields: ['usuario']},
    },
});

export const padelEntities = defineEntities({
    provincias,
    localidades,
    clubes,
    canchas,
    horarios,
    usuarios,
    administradores,
    encargados_club,
    reservas,
    bloques_reservados,
    partidas,
    partida_jugadores,
});

export const entityLabels = {
    provincias: 'Provincias',
    localidades: 'Localidades',
    clubes: 'Clubes',
    canchas: 'Canchas',
    horarios: 'Horarios',
    usuarios: 'Usuarios',
    administradores: 'Administradores',
    encargados_club: 'Encargados de Club',
    reservas: 'Reservas',
    bloques_reservados: 'Bloques reservados',
    partidas: 'Partidas',
    partida_jugadores: 'Jugadores en Partidas',
} satisfies Record<keyof typeof padelEntities, string>;

const snapshot = captureSystemSnapshot(padelContext, {
    systemId: 'padel',
    entities: padelEntities,
    records: padelContext.records,
});
if (!snapshot.ok) throw new Error(JSON.stringify(snapshot.problems));
export const ssot = snapshot.value;

export const sqlMapping = padelSqlMapping satisfies SqlTypeMapping<typeof ssot>;
export const fromSql = padelFromSql;

export const padelSystem = defineAppSystem({
    context: padelContext,
    entities: padelEntities,
    entityLabels,
    authenticationEntity,
    sqlMapping,
    fromSql,
    administrators: {entity: 'administradores'},
    publicRegistration: true,
    timezone: PADEL_TIMEZONE,
});
export type PadelSystem = typeof padelSystem;
