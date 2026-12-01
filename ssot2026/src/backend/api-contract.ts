// Backend-only specialization of the public protocol parameterized by an AppSystem.
import type {EntityDef, EntityInfoOf} from 'system-definition';
import type {AppSystem, EntityName, StoredRow} from './app-system.js';
import type {EntityResponse as BrowserEntityResponse, InputConstraints} from './browser-contract.js';
export type {EntityName, StoredRow} from './app-system.js';
export type {EntityWindow, ApiError, AuthenticatedUser, LoginResponse, RecoveryCodesResponse, InputConstraints} from './browser-contract.js';

export type EntityNamesResponse<S extends AppSystem> = {name: EntityName<S>; label: string}[];
export type EntityQuery<S extends AppSystem, E extends EntityName<S> = EntityName<S>> = E extends EntityName<S> ? {
    filter?: string; sort?: keyof EntityRow<S, E> & string; direction?: 'asc' | 'desc'; page?: number;
    where?: Readonly<Partial<EntityRow<S, E>>>;
} : never;
type Definitions<S extends AppSystem, E extends EntityName<S>> = S['entities'][E]['fields'];
type AllowedNames<S extends AppSystem, E extends EntityName<S>, P extends 'readable' | 'writable' | 'visible'> = {
    [K in keyof Definitions<S, E>]: Definitions<S, E>[K] extends Record<P, false> ? never : K
}[keyof Definitions<S, E>] & keyof StoredRow<S, E>;
export type EntityRow<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S>
    ? Pick<StoredRow<S, E>, AllowedNames<S, E, 'readable'>> : never;
type InputName<S extends AppSystem, E extends EntityName<S>, K extends keyof Definitions<S, E>> =
    Definitions<S, E>[K] extends {inputName: infer N extends string} ? N : K & string;
type InputFields<S extends AppSystem, E extends EntityName<S>> = {
    [K in AllowedNames<S, E, 'writable'> as InputName<S, E, K>]: StoredRow<S, E>[K]
};
type OptionalInputs<S extends AppSystem, E extends EntityName<S>> = {
    [K in AllowedNames<S, E, 'writable'>]: Definitions<S, E>[K] extends {transform: 'password'} ? InputName<S, E, K> : never
}[AllowedNames<S, E, 'writable'>] & keyof InputFields<S, E>;
export type EntityInput<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S>
    ? Omit<InputFields<S, E>, OptionalInputs<S, E>> & Partial<Pick<InputFields<S, E>, OptionalInputs<S, E>>> : never;
export type EntityCreate<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S> ? InputFields<S, E> : never;

type Fields<S extends AppSystem, E extends EntityName<S>> =
    S['entities'][E] extends EntityDef<S['context']> ? EntityInfoOf<S['context'], S['entities'][E]>['fields'] : never;
type DisplayColumn<T> = T extends {name: string; label: string; type: string; nullable: boolean}
    ? Pick<T, 'name' | 'label' | 'type' | 'nullable'> & {writable: boolean; constraints: InputConstraints} : never;
export type EntityColumn<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S>
    ? DisplayColumn<Fields<S, E>[AllowedNames<S, E, 'readable'> & AllowedNames<S, E, 'visible'> & keyof Fields<S, E>]> : never;
type InputColumn<T, N, D> = T extends {label: string; type: string; nullable: boolean}
    ? Pick<T, 'label' | 'nullable'> & {name: N; type: D extends {inputType: infer I extends string} ? I : T['type'];
        constraints: InputConstraints; optionalOnUpdate: boolean} : never;
export type EntityInputColumn<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S> ? {
    [K in AllowedNames<S, E, 'writable'>]: InputColumn<Fields<S, E>[K & keyof Fields<S, E>], InputName<S, E, K>, Definitions<S, E>[K]>
}[AllowedNames<S, E, 'writable'>] : never;

export type EntityForeignKey<S extends AppSystem> = {
    [E in EntityName<S>]: {
        name: string;
        entity: E;
        fields: Readonly<Record<string, keyof EntityRow<S, E> & string>>;
        displayFields: readonly (keyof EntityRow<S, E> & string)[];
        nameFields: readonly (keyof EntityRow<S, E> & string)[];
        comboBoxFields: readonly (keyof EntityRow<S, E> & string)[];
    }
}[EntityName<S>];

export type EntityResponse<S extends AppSystem, E extends EntityName<S> = EntityName<S>> = E extends EntityName<S>
    ? Pick<BrowserEntityResponse, 'label' | 'browsing' | 'versions' | 'window'> & {
        name: E;
        pk: S['entities'][E]['pk'];
        columns: EntityColumn<S, E>[];
        inputs: EntityInputColumn<S, E>[];
        foreignKeys: EntityForeignKey<S>[];
        rows: EntityRow<S, E>[];
    } : never;
export type EntityKey<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S>
    ? Pick<EntityRow<S, E>, S['entities'][E]['pk'][number] & keyof EntityRow<S, E>> : never;
export type DeleteDependencyBlocker<S extends AppSystem> = {
    [E in EntityName<S>]: {
        entity: E;
        relationship: string;
        count: number;
        keys: EntityKey<S, E>[];
    }
}[EntityName<S>];
export type DeleteDependencyCheck<S extends AppSystem> = {blockers: DeleteDependencyBlocker<S>[]};
export type EntityUpdate<S extends AppSystem, E extends EntityName<S>> = E extends EntityName<S> ? {
    key: EntityKey<S, E>;
    row: EntityInput<S, E>;
    version: string;
} : never;
