import {
    boxType,
    notParsed,
    parsed,
    sqlTypes,
    type SqlType,
    type TypeBehaviour,
    type TypeProvider,
} from 'system-definition';
import {
    baseInputConstraints,
    baseTypeBehaviours,
    baseTypeDefs,
    type InputConstraints,
    type SqlValueDecoder,
} from 'ssot2026';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const BLOCK_TIME_PATTERN = /^(\d{2}):(\d{2})$/;
const PG_EXACT_MINUTE_TIME_PATTERN = /^(\d{2}:\d{2}):00$/;

function daysInMonth(year: number, month: number): number {
    if (month === 2) {
        const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
        return leap ? 29 : 28;
    }
    if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
    return 31;
}

export function isFecha(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const match = DATE_PATTERN.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1 || month < 1 || month > 12) return false;
    return day >= 1 && day <= daysInMonth(year, month);
}

export function isHoraBloque(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const match = BLOCK_TIME_PATTERN.exec(value);
    if (!match) return false;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour === 24) return minute === 0;
    return hour >= 0 && hour <= 23 && (minute === 0 || minute === 30);
}

export function normalizeSqlTime(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    const match = PG_EXACT_MINUTE_TIME_PATTERN.exec(value);
    return match ? match[1]! : value;
}

export const horaBloqueOptions: readonly string[] = [
    ...Array.from({length: 24}, (_, hour) => {
        const hh = String(hour).padStart(2, '0');
        return [`${hh}:00`, `${hh}:30`];
    }).flat(),
    '24:00',
];

export const fechaBehaviour: TypeBehaviour<string> = {
    check: isFecha,
    deserialize: text => isFecha(text) ? parsed(text) : notParsed('type.fecha'),
    serialize: value => value,
};

export const horaBloqueBehaviour: TypeBehaviour<string> = {
    check: isHoraBloque,
    deserialize: text => isHoraBloque(text) ? parsed(text) : notParsed('type.hora_bloque'),
    serialize: value => value,
};

export const padelTypeDefs = {
    ...baseTypeDefs,
    fecha: {tsType: boxType<string>()},
    hora_bloque: {tsType: boxType<string>()},
};

export const padelTypeBehaviours = {
    ...baseTypeBehaviours,
    fecha: fechaBehaviour,
    hora_bloque: horaBloqueBehaviour,
} satisfies TypeProvider<typeof padelTypeDefs>;

export const padelInputConstraints = {
    ...baseInputConstraints,
    fecha: {minLength: 10, maxLength: 10, format: 'date', placeholder: 'AAAA-MM-DD'},
    hora_bloque: {minLength: 5, maxLength: 5, options: horaBloqueOptions, placeholder: 'HH:MM'},
} satisfies Record<keyof typeof padelTypeDefs, InputConstraints>;

export const padelSqlMapping = {
    text: sqlTypes.text,
    integer: sqlTypes.integer,
    boolean: sqlTypes.boolean,
    posInteger: sqlTypes.integer,
    password: sqlTypes.text,
    fecha: sqlTypes.date,
    hora_bloque: sqlTypes.time,
} satisfies Record<keyof typeof padelTypeDefs, SqlType>;

export const padelFromSql = {
    hora_bloque: normalizeSqlTime,
} satisfies Partial<Record<keyof typeof padelTypeDefs, SqlValueDecoder>>;
