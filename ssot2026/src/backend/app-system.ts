import {
    completeEntity,
    instanceProblems,
    type AnyEntityDef,
    type CoreFieldDef,
    type CoreFieldInfo,
    type EntityDef,
    type EntityInfo,
    type EntityInstanceType,
    type Problem,
    type RecordDef,
    type SqlType,
    type SystemEntityContext,
    type TypeCollection,
    type ValidatorCollection,
} from 'system-definition';
import type {InputConstraints} from './browser-contract.js';

export type AppFieldDef<TTypes extends TypeCollection> = CoreFieldDef<TTypes> & {
    isName?: boolean;
    inComboBox?: boolean;
    label?: string;
    description?: string;
    maxLength?: number;
    readable?: boolean;
    visible?: boolean;
    writable?: boolean;
    inputName?: string;
    inputType?: keyof TTypes & string;
    transform?: 'username' | 'password' | null;
    onCreate?: 'uuid' | 'empty-array' | null;
    onUpdate?: 'uuid' | null;
    onPasswordChange?: 'empty-array' | null;
};

export type AppFieldInfo = CoreFieldInfo<TypeCollection> & {
    readonly type: string;
    readonly isName: boolean;
    readonly inComboBox?: boolean;
    readonly label: string;
    readonly description: string;
    readonly maxLength: number;
    readonly readable: boolean;
    readonly visible: boolean;
    readonly writable: boolean;
    readonly inputName: string;
    readonly inputType: string;
    readonly inputConstraints: InputConstraints;
    readonly transform: 'username' | 'password' | null;
    readonly onCreate: 'uuid' | 'empty-array' | null;
    readonly onUpdate: 'uuid' | null;
    readonly onPasswordChange: 'empty-array' | null;
};

export type AppContext = SystemEntityContext & {
    readonly completeField: (fieldDef: never, name: string) => AppFieldInfo;
    readonly validators?: ValidatorCollection;
};

export type AppEntityInfo = EntityInfo<AppContext>;

export type AdministratorsConfig = {
    readonly entity: string;
    readonly userColumn?: string;
};

export type SqlValueDecoder = (value: unknown) => unknown;

export type AppSystem = {
    readonly context: AppContext;
    readonly entities: Readonly<Record<string, AnyEntityDef>>;
    readonly entityLabels: Readonly<Record<string, string>>;
    readonly authenticationEntity: string;
    readonly sqlMapping: Readonly<Record<string, SqlType>>;
    readonly fromSql?: Readonly<Partial<Record<string, SqlValueDecoder>>>;
    readonly schema?: string;
    readonly administrators?: AdministratorsConfig;
    readonly publicRegistration?: boolean;
    readonly timezone?: string;
};

export type EntityName<S extends AppSystem> = keyof S['entities'] & string;

export type StoredRow<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S>
    ? (S['entities'][E] extends EntityDef<S['context']> ? EntityInstanceType<S['context'], S['entities'][E]> : never)
    : never;

export type AuthSessionRow = {
    readonly id: string;
    readonly usuario: string;
    readonly version_sesion: string;
};

export type AuthCredentialRow = AuthSessionRow & {
    readonly contrasena_hash: string;
    readonly recuperacion_hashes: string;
};

export type AuthSessionSystem<S extends AppSystem> = {
    readonly authenticationEntity: EntityName<S>;
} & (StoredRow<S, S['authenticationEntity'] & EntityName<S>> extends AuthSessionRow ? unknown : {
    readonly authenticationEntity: never;
});

export type AuthCredentialSystem<S extends AppSystem> = AuthSessionSystem<S> & (
    StoredRow<S, S['authenticationEntity'] & EntityName<S>> extends AuthCredentialRow ? unknown : {
        readonly authenticationEntity: never;
    }
);

type AdminUserColumn<A> = A extends {readonly userColumn: infer C extends string} ? C : 'usuario';

export type AdministratorsSystem<S extends AppSystem> = S extends {readonly administrators: infer A extends AdministratorsConfig}
    ? (A['entity'] extends EntityName<S>
        ? (AdminUserColumn<A> extends keyof StoredRow<S, A['entity']>
            ? (StoredRow<S, A['entity']>[AdminUserColumn<A>] extends string
                ? unknown
                : {readonly administrators: never})
            : {readonly administrators: never})
        : {readonly administrators: never})
    : unknown;

export type ValidatedAppSystem<S extends AppSystem> = AuthSessionSystem<S> & AdministratorsSystem<S> & {
    readonly entityLabels: Readonly<Record<EntityName<S>, string>>;
    readonly sqlMapping: Readonly<Record<keyof S['context']['types'] & string, SqlType>>;
    readonly fromSql?: Readonly<Partial<Record<keyof S['context']['types'] & string, SqlValueDecoder>>>;
};

export function defineAppSystem<const S extends AppSystem>(system: S & ValidatedAppSystem<S>): S {
    return system;
}

export function decodeSqlValue(
    system: Pick<AppSystem, 'fromSql'>,
    type: string,
    value: unknown,
): unknown {
    if (value === null || value === undefined) return value;
    const decoder = system.fromSql?.[type];
    return decoder ? decoder(value) : value;
}

export function systemSchema(system: Pick<AppSystem, 'schema'>): string {
    return system.schema ?? 'ssot';
}

export function completeSystemEntity(context: AppContext, definition: AnyEntityDef): AppEntityInfo {
    return completeEntity(context, definition as unknown as EntityDef<AppContext>);
}

export function validateFields(
    context: AppContext,
    fields: Readonly<Record<string, AppFieldInfo>>,
    value: unknown,
): readonly Problem[] {
    return instanceProblems(context, fields as RecordDef<AppContext>, value);
}

export function resolveAuthEntity(
    system: AppSystem,
    requiredFields: readonly string[] = ['id', 'usuario', 'version_sesion'],
): AppEntityInfo {
    const definition = system.entities[system.authenticationEntity];
    if (!definition) {
        throw new Error(`La entidad de autenticación "${system.authenticationEntity}" no existe en el sistema.`);
    }
    const entity = completeSystemEntity(system.context, definition);
    const missing = requiredFields.filter(field => !Object.hasOwn(entity.fields, field));
    if (missing.length) {
        throw new Error(`La entidad de autenticación "${entity.name}" debe definir los campos: ${missing.join(', ')}.`);
    }
    return entity;
}

export function resolveAdministrators(system: AppSystem): {readonly entity: AppEntityInfo; readonly userColumn: string} | null {
    if (!system.administrators) return null;
    const {entity: entityName, userColumn = 'usuario'} = system.administrators;
    const definition = system.entities[entityName];
    if (!definition) {
        throw new Error(`La entidad de administradores "${entityName}" no existe en el sistema.`);
    }
    const entity = completeSystemEntity(system.context, definition);
    if (!Object.hasOwn(entity.fields, userColumn)) {
        throw new Error(`La entidad de administradores "${entity.name}" debe definir el campo "${userColumn}".`);
    }
    return {entity, userColumn};
}
