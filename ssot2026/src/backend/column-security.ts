import type {AppEntityInfo, AppFieldInfo} from './app-system.js';

export function allowedFields(entity: AppEntityInfo, operation: 'read' | 'write'): Record<string, AppFieldInfo> {
    return Object.fromEntries(Object.entries(entity.fields).filter(([, field]) => operation === 'read' ? field.readable : field.writable));
}
