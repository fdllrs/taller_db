import {boxType, commonTypeBehaviours, commonTypeDefs, notParsed, parsed, type TypeBehaviour, type TypeProvider} from 'system-definition';
import type {InputConstraints} from './browser-contract.js';
export type {InputConstraints} from './browser-contract.js';

export const baseTypeDefs = {
    ...commonTypeDefs,
    posInteger: {...commonTypeDefs.integer, minimum: 1},
    password: {...commonTypeDefs.text, minLength: 12, maxLength: 128},
};

export const posIntegerBehaviour: TypeBehaviour<number> = {
    check: (value): value is number => commonTypeBehaviours.integer.check(value) && value >= baseTypeDefs.posInteger.minimum,
    deserialize: text => {
        const result = commonTypeBehaviours.integer.deserialize(text);
        return result.ok && posIntegerBehaviour.check(result.value) ? result : notParsed('type.posInteger');
    },
    serialize: commonTypeBehaviours.integer.serialize,
};

export function enumBehaviour<T extends readonly string[]>(values: T, name: string): TypeBehaviour<T[number]> {
    const check = (value: unknown): value is T[number] => typeof value === 'string' && values.includes(value);
    return {
        check,
        deserialize: text => check(text) ? parsed(text) : notParsed(`type.${name}`),
        serialize: value => value,
    };
}

export const passwordBehaviour: TypeBehaviour<string> = {
    check: (value): value is string => typeof value === 'string' &&
        value.length >= baseTypeDefs.password.minLength && value.length <= baseTypeDefs.password.maxLength,
    deserialize: text => passwordBehaviour.check(text) ? parsed(text) : notParsed('type.password'),
    serialize: value => value,
};

export const baseTypeBehaviours = {
    ...commonTypeBehaviours,
    posInteger: posIntegerBehaviour,
    password: passwordBehaviour,
} satisfies TypeProvider<typeof baseTypeDefs>;

export const baseInputConstraints = {
    text: {minLength: null, maxLength: null},
    integer: {minLength: null, maxLength: null},
    boolean: {minLength: null, maxLength: null},
    posInteger: {minLength: null, maxLength: null, minimum: baseTypeDefs.posInteger.minimum},
    password: {minLength: baseTypeDefs.password.minLength, maxLength: baseTypeDefs.password.maxLength},
} satisfies Record<keyof typeof baseTypeDefs, InputConstraints>;

// Example academic system types kept for ssot2026's built-in test fixture.
const regularidadValues = ['Libre', 'Regular'] as const;
const cuatrimestreValues = ['1C', '2C'] as const;

export const appTypeDefs = {
    ...baseTypeDefs,
    regularidad: {tsType: boxType<typeof regularidadValues[number]>(), values: regularidadValues},
    cuatrimestre: {tsType: boxType<typeof cuatrimestreValues[number]>(), values: cuatrimestreValues},
};

export const appTypeBehaviours = {
    ...baseTypeBehaviours,
    regularidad: enumBehaviour(appTypeDefs.regularidad.values, 'regularidad'),
    cuatrimestre: enumBehaviour(appTypeDefs.cuatrimestre.values, 'cuatrimestre'),
} satisfies TypeProvider<typeof appTypeDefs>;

export const inputConstraints = {
    ...baseInputConstraints,
    regularidad: {minLength: null, maxLength: null, options: appTypeDefs.regularidad.values},
    cuatrimestre: {minLength: null, maxLength: null, options: appTypeDefs.cuatrimestre.values},
} satisfies Record<keyof typeof appTypeDefs, InputConstraints>;
