import {boxType, completeCoreField, defineEntities, defineEntity, defineRecord, defineTypes, notParsed, parsed, sqlTypes, withRecords, type TypeBehaviour, type TypeProvider} from 'system-definition';
import {ApiFailure} from '../src/backend/api-errors.js';
import {defineAppSystem, type AppFieldDef} from '../src/backend/app-system.js';
import type {ApiError, DeleteDependencyBlocker, EntityColumn, EntityCreate, EntityForeignKey, EntityInput, EntityKey, EntityQuery, EntityResponse, EntityRow} from '../src/backend/api-contract.js';
import type {ExampleSystem} from '../src/backend/system.js';
import {baseInputConstraints, baseTypeBehaviours, baseTypeDefs} from '../src/backend/value-types.js';
import {checkDeleteDependencies, createRow, deleteRow, deleteRows, loadEntity, updateRow} from '../src/frontend/api.js';

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;

// ExampleSystem checks: concrete literal types, nullability, enums, and column security survive generic parameterization.
export type BackendFitsBrowser = Assert<EntityResponse<ExampleSystem> extends import('../src/backend/browser-contract.js').EntityResponse ? true : false>;
export type NoAnyInRow = Assert<Equal<IsAny<EntityRow<ExampleSystem, 'materias'>>, false>>;
export type NoAnyInResponse = Assert<Equal<IsAny<EntityResponse<ExampleSystem>>, false>>;
export type RequiredPrimaryKey = Assert<Equal<EntityRow<ExampleSystem, 'materias'>['cod_mat'], string>>;
export type RequiredDepartmentKey = Assert<Equal<EntityRow<ExampleSystem, 'materias'>['cod_dep'], string>>;
export type NullableText = Assert<Equal<EntityRow<ExampleSystem, 'materias'>['materia'], string | null>>;
export type NullableBoolean = Assert<Equal<EntityRow<ExampleSystem, 'materias'>['obligatoria'], boolean | null>>;
export type NullableInteger = Assert<Equal<EntityRow<ExampleSystem, 'pabellones'>['pisos'], number | null>>;
export type ColumnLiteral = Assert<Equal<Extract<EntityColumn<ExampleSystem, 'materias'>, {name: 'obligatoria'}>['type'], 'boolean'>>;
export type MinimumMetadata = Assert<Equal<keyof EntityColumn<ExampleSystem, 'materias'>, 'name' | 'label' | 'type' | 'nullable' | 'writable' | 'constraints'>>;
export type PrimaryKey = Assert<Equal<keyof EntityKey<ExampleSystem, 'materias'>, 'cod_mat' | 'cod_dep'>>;
export type EnrollmentPrimaryKey = Assert<Equal<keyof EntityKey<ExampleSystem, 'enrolamientos'>, 'legajo' | 'cod_mat' | 'cod_dep' | 'año' | 'cuatrimestre'>>;
export type EnrollmentYear = Assert<Equal<EntityRow<ExampleSystem, 'enrolamientos'>['año'], number>>;
export type EnrollmentRegularidad = Assert<Equal<EntityRow<ExampleSystem, 'enrolamientos'>['regularidad'], 'Libre' | 'Regular' | null>>;
export type EnrollmentCuatrimestre = Assert<Equal<EntityRow<ExampleSystem, 'enrolamientos'>['cuatrimestre'], '1C' | '2C'>>;
// @ts-expect-error Enum values preserve the SSOT's exact spelling.
export const invalidRegularidad: EntityRow<ExampleSystem, 'enrolamientos'>['regularidad'] = 'libre';
// @ts-expect-error Cuatrimestre is a literal enum, not a numeric index.
export const invalidCuatrimestre: EntityRow<ExampleSystem, 'enrolamientos'>['cuatrimestre'] = 1;
export type EntityAndRowsStayTogether = Assert<Equal<Extract<EntityResponse<ExampleSystem>, {name: 'pabellones'}>['rows'][number], EntityRow<ExampleSystem, 'pabellones'>>>;
export type DependencyKeysStayWithEntity = Assert<Equal<Extract<DeleteDependencyBlocker<ExampleSystem>, {entity: 'materias'}>['keys'][number], EntityKey<ExampleSystem, 'materias'>>>;
export const planReference: EntityForeignKey<ExampleSystem> = {
    name: 'plan', entity: 'planes', fields: {plan: 'plan'},
    displayFields: ['plan', 'descripcion'], nameFields: ['descripcion'], comboBoxFields: [],
};
// @ts-expect-error Reference labels cannot expose private password hashes.
export const secretReference: EntityForeignKey<ExampleSystem> = {name: 'user', entity: 'usuarios', fields: {user: 'id'}, displayFields: ['contrasena_hash'], nameFields: [], comboBoxFields: []};
// @ts-expect-error Reference nameFields cannot expose private password hashes.
export const secretNameReference: EntityForeignKey<ExampleSystem> = {name: 'user', entity: 'usuarios', fields: {user: 'id'}, displayFields: ['id'], nameFields: ['contrasena_hash'], comboBoxFields: []};
// @ts-expect-error Reference comboBoxFields cannot expose private password hashes.
export const secretComboReference: EntityForeignKey<ExampleSystem> = {name: 'user', entity: 'usuarios', fields: {user: 'id'}, displayFields: ['id'], nameFields: [], comboBoxFields: ['contrasena_hash']};
// @ts-expect-error Entity names come from the SSOT.
export type UnknownEntity = EntityRow<ExampleSystem, 'users'>;
// @ts-expect-error Fields cannot be taken from another entity.
export type WrongField = EntityRow<ExampleSystem, 'materias'>['pisos'];
// @ts-expect-error Storage and validation metadata are not in the browser contract.
export type HiddenMetadata = EntityColumn<ExampleSystem, 'materias'>['validators'];
// @ts-expect-error The entity primary key is required.
export const nullKey: EntityRow<ExampleSystem, 'materias'>['cod_mat'] = null;
// @ts-expect-error Boolean values cannot be strings.
export const stringBoolean: EntityRow<ExampleSystem, 'materias'>['obligatoria'] = 'true';

// The browser accepts names discovered at runtime, including new backend entities.
void createRow('a-new-table', {new_field: 'value'});
void loadEntity('a-new-table', {sort: 'new_field', where: {new_field: 1}});
void updateRow('a-new-table', {key: {new_key: 1}, version: '1', row: {new_field: true}});
// @ts-expect-error Updating still requires the version originally read.
void updateRow('a-new-table', {key: {new_key: 1}, row: {new_field: true}});
// @ts-expect-error Values must belong to the SSOT's supported value types.
void createRow('a-new-table', {new_field: {arbitrary: 'object'}});
// @ts-expect-error Primary keys cannot be null.
void deleteRow('a-new-table', {new_key: null});
void deleteRows('a-new-table', [{new_key: 1}]);
void checkDeleteDependencies('a-new-table', [{new_key: 1}]);
// Backend authoring retains the concrete SSOT constraints.
// @ts-expect-error Query columns belong to the selected entity.
export const wrongSort: EntityQuery<ExampleSystem, 'planes'> = {sort: 'usuario'};
// @ts-expect-error Equality filters preserve SSOT value types.
export const wrongFilter: EntityQuery<ExampleSystem, 'planes'> = {where: {plan: '1'}};
// @ts-expect-error Bulk keys require every component.
export const incompleteKey: EntityKey<ExampleSystem, 'materias'> = {cod_mat: 'ALG'};

export type PublicUserFields = Assert<Equal<keyof EntityRow<ExampleSystem, 'usuarios'>, 'id' | 'usuario'>>;
export type PublicUserColumns = Assert<Equal<EntityColumn<ExampleSystem, 'usuarios'>['name'], 'usuario'>>;
export type WritableUserFields = Assert<Equal<keyof EntityInput<ExampleSystem, 'usuarios'>, 'usuario' | 'contrasena'>>;
// @ts-expect-error Password hashes cannot be read through the public API.
export type HiddenPassword = EntityRow<ExampleSystem, 'usuarios'>['contrasena_hash'];
// @ts-expect-error A password is required when creating a user.
export const missingPassword: EntityCreate<ExampleSystem, 'usuarios'> = {usuario: 'usuario'};
// @ts-expect-error Recovery hashes cannot be assigned through the public API.
export const privateInput: EntityCreate<ExampleSystem, 'usuarios'> = {usuario: 'usuario', contrasena: 'a-long-password', recuperacion_hashes: '[]'};
void createRow('usuarios', {usuario: 'usuario', contrasena: 'a-long-password'});
void updateRow('usuarios', {key: {id: 'id'}, version: '1', row: {usuario: 'usuario'}});
// @ts-expect-error There are no per-account roles.
export const roleInput: EntityCreate<ExampleSystem, 'usuarios'> = {usuario: 'usuario', contrasena: 'a-long-password', administrador: true};

// Second independent custom system proves api-contract is generic over any AppSystem without coupling to system.ts.
const statusValues = ['open', 'closed'] as const;
const customTypeDefs = {
    ...baseTypeDefs,
    status: {tsType: boxType<typeof statusValues[number]>(), values: statusValues},
    isoDate: {tsType: boxType<string>()},
};
const statusBehaviour: TypeBehaviour<typeof statusValues[number]> = {
    check: (value): value is typeof statusValues[number] => typeof value === 'string' && statusValues.includes(value as typeof statusValues[number]),
    deserialize: text => statusBehaviour.check(text) ? parsed(text) : notParsed('type.status'),
    serialize: value => value,
};
const isoDateBehaviour: TypeBehaviour<string> = {
    check: (value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value),
    deserialize: text => isoDateBehaviour.check(text) ? parsed(text) : notParsed('type.isoDate'),
    serialize: value => value,
};
const customConstraints = {
    ...baseInputConstraints,
    status: {minLength: null, maxLength: null, options: statusValues},
    isoDate: {minLength: 10, maxLength: 10},
};
const customTypes = defineTypes({
    types: customTypeDefs,
    behaviours: {
        ...baseTypeBehaviours,
        status: statusBehaviour,
        isoDate: isoDateBehaviour,
    } satisfies TypeProvider<typeof customTypeDefs>,
    completeField: (fieldDef: AppFieldDef<typeof customTypeDefs>, name: string) => ({
        ...completeCoreField(fieldDef, name),
        isName: fieldDef.isName ?? false,
        label: fieldDef.label ?? name,
        description: fieldDef.description ?? '',
        maxLength: fieldDef.maxLength ?? 100,
        readable: fieldDef.readable ?? true,
        visible: fieldDef.visible ?? true,
        writable: fieldDef.writable ?? true,
        inputName: fieldDef.inputName ?? name,
        inputType: fieldDef.inputType ?? fieldDef.type,
        inputConstraints: customConstraints[fieldDef.inputType ?? fieldDef.type],
        transform: fieldDef.transform ?? null,
        onCreate: fieldDef.onCreate ?? null,
        onUpdate: fieldDef.onUpdate ?? null,
        onPasswordChange: fieldDef.onPasswordChange ?? null,
    }),
});
const account = defineRecord(customTypes, {
    id: {type: 'text', nullable: false, writable: false as const, visible: false as const, onCreate: 'uuid' as const},
    usuario: {type: 'text', nullable: false, transform: 'username' as const},
    contrasena_hash: {type: 'text', nullable: false, readable: false as const, inputName: 'contrasena' as const, inputType: 'password' as const, transform: 'password' as const},
    recuperacion_hashes: {type: 'text', nullable: false, readable: false as const, writable: false as const, onCreate: 'empty-array' as const, onPasswordChange: 'empty-array' as const},
    version_sesion: {type: 'text', nullable: false, readable: false as const, writable: false as const, onCreate: 'uuid' as const, onUpdate: 'uuid' as const},
});
const task = defineRecord(customTypes, {
    code: {type: 'text'},
    title: {type: 'text', isName: true},
    due: {type: 'isoDate', inComboBox: true},
    status: {type: 'status', nullable: false},
});
const customContext = withRecords(customTypes, {account, task});
const accounts = defineEntity(customContext, {name: 'accounts', record: 'account', pk: ['id'], uks: {usuario_unico: ['usuario']}});
const tasks = defineEntity(customContext, {name: 'tasks', record: 'task', pk: ['code']});
const customEntities = defineEntities({accounts, tasks});
const customSystem = defineAppSystem({
    context: customContext,
    entities: customEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks'},
    authenticationEntity: 'accounts',
    sqlMapping: {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
        status: sqlTypes.text,
        isoDate: sqlTypes.date,
    },
});
type CustomSystem = typeof customSystem;
export type CustomBackendFitsBrowser = Assert<EntityResponse<CustomSystem> extends import('../src/backend/browser-contract.js').EntityResponse ? true : false>;
export type CustomTaskCode = Assert<Equal<EntityRow<CustomSystem, 'tasks'>['code'], string>>;
export type CustomTaskStatus = Assert<Equal<EntityRow<CustomSystem, 'tasks'>['status'], 'open' | 'closed'>>;
export type CustomTaskDue = Assert<Equal<EntityRow<CustomSystem, 'tasks'>['due'], string | null>>;
export type CustomTaskDueColumn = Assert<Equal<Extract<EntityColumn<CustomSystem, 'tasks'>, {name: 'due'}>['type'], 'isoDate'>>;
// @ts-expect-error Custom system does not have academic entities.
export type NoAcademicEntity = EntityRow<CustomSystem, 'materias'>;
// @ts-expect-error Custom enum values are strictly checked.
export const badStatus: EntityRow<CustomSystem, 'tasks'>['status'] = 'pending';
export const invalidAuthSystem = defineAppSystem({
    context: customContext,
    entities: customEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks'},
    // @ts-expect-error Authentication entity must have id, usuario and version_sesion.
    authenticationEntity: 'tasks',
    sqlMapping: {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
        status: sqlTypes.text,
        isoDate: sqlTypes.date,
    },
});
export const missingLabelSystem = defineAppSystem({
    context: customContext,
    entities: customEntities,
    // @ts-expect-error Every entity must have a label in entityLabels.
    entityLabels: {accounts: 'Accounts'},
    authenticationEntity: 'accounts',
    sqlMapping: {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
        status: sqlTypes.text,
        isoDate: sqlTypes.date,
    },
});
export const missingSqlTypeSystem = defineAppSystem({
    context: customContext,
    entities: customEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks'},
    authenticationEntity: 'accounts',
    // @ts-expect-error Every context type must have a SQL mapping.
    sqlMapping: {
        text: sqlTypes.text,
        integer: sqlTypes.integer,
        boolean: sqlTypes.boolean,
        posInteger: sqlTypes.integer,
        password: sqlTypes.text,
        status: sqlTypes.text,
    },
});

const adminRecord = defineRecord(customTypes, {
    usuario: {type: 'text'},
});
const staffRecord = defineRecord(customTypes, {
    login: {type: 'text'},
});
const adminContext = withRecords(customTypes, {account, task, adminRecord, staffRecord});
const adminAccounts = defineEntity(adminContext, {name: 'accounts', record: 'account', pk: ['id'], uks: {usuario_unico: ['usuario']}});
const adminTasks = defineEntity(adminContext, {name: 'tasks', record: 'task', pk: ['code']});
const administradores = defineEntity(adminContext, {name: 'administradores', record: 'adminRecord', pk: ['usuario']});
const staff = defineEntity(adminContext, {name: 'staff', record: 'staffRecord', pk: ['login']});
const adminEntities = defineEntities({accounts: adminAccounts, tasks: adminTasks, administradores, staff});
const adminSqlMapping = {
    text: sqlTypes.text,
    integer: sqlTypes.integer,
    boolean: sqlTypes.boolean,
    posInteger: sqlTypes.integer,
    password: sqlTypes.text,
    status: sqlTypes.text,
    isoDate: sqlTypes.date,
};
export const validAdminSystem = defineAppSystem({
    context: adminContext,
    entities: adminEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks', administradores: 'Administradores', staff: 'Staff'},
    authenticationEntity: 'accounts',
    administrators: {entity: 'administradores'},
    sqlMapping: adminSqlMapping,
});
export const validCustomColumnAdminSystem = defineAppSystem({
    context: adminContext,
    entities: adminEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks', administradores: 'Administradores', staff: 'Staff'},
    authenticationEntity: 'accounts',
    administrators: {entity: 'staff', userColumn: 'login'},
    sqlMapping: adminSqlMapping,
});
export const invalidAdminEntitySystem = defineAppSystem({
    context: adminContext,
    entities: adminEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks', administradores: 'Administradores', staff: 'Staff'},
    authenticationEntity: 'accounts',
    // @ts-expect-error Administrators entity must exist in the system.
    administrators: {entity: 'missing'},
    sqlMapping: adminSqlMapping,
});
export const invalidAdminColumnSystem = defineAppSystem({
    context: adminContext,
    entities: adminEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks', administradores: 'Administradores', staff: 'Staff'},
    authenticationEntity: 'accounts',
    // @ts-expect-error Administrators entity must define the configured userColumn.
    administrators: {entity: 'tasks'},
    sqlMapping: adminSqlMapping,
});
export const invalidCustomAdminColumnSystem = defineAppSystem({
    context: adminContext,
    entities: adminEntities,
    entityLabels: {accounts: 'Accounts', tasks: 'Tasks', administradores: 'Administradores', staff: 'Staff'},
    authenticationEntity: 'accounts',
    // @ts-expect-error Custom userColumn must exist on the administrators entity.
    administrators: {entity: 'staff', userColumn: 'usuario'},
    sqlMapping: adminSqlMapping,
});
export const codedFailure: ApiFailure = new ApiFailure(409, 'Ocupado.', [], 'horario_ocupado');
export const optionsFailure: ApiFailure = new ApiFailure(403, 'Sin permiso.', {codigo: 'no_autorizado'});
export const codedErrorPayload: ApiError = {error: 'Ocupado.', codigo: 'horario_ocupado'};
export type ApiErrorCodeIsString = Assert<Equal<ApiError['codigo'], string | undefined>>;
