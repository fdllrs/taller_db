export const DEFAULT_VISTAS = ['agenda'] as const;
export type DefaultVistaId = (typeof DEFAULT_VISTAS)[number];
export type VistaId = string;
export const DEFAULT_VISTA: DefaultVistaId = 'agenda';

export type ClubUrlState = {
    readonly vista: VistaId;
    readonly club?: string;
    readonly fecha?: string;
    readonly params: Readonly<Record<string, string>>;
};

export type FormatClubUrlInput = {
    readonly vista: VistaId;
    readonly club?: string | undefined;
    readonly fecha?: string | undefined;
    readonly params?: Readonly<Record<string, string | undefined>> | undefined;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseUrlState(
    search: string,
    allowedVistas: readonly string[] = DEFAULT_VISTAS,
): ClubUrlState {
    const query = new URLSearchParams(search);
    const rawVista = query.get('vista');
    const vista: VistaId = rawVista !== null && allowedVistas.includes(rawVista) ? rawVista : DEFAULT_VISTA;
    const rawClub = query.get('club')?.trim() ?? '';
    const rawFecha = query.get('fecha')?.trim() ?? '';
    const params: Record<string, string> = {};
    for (const [key, value] of query.entries()) {
        if (key === 'vista' || key === 'club' || key === 'fecha') continue;
        params[key] = value;
    }
    return {
        vista,
        ...(rawClub !== '' ? {club: rawClub} : {}),
        ...(DATE_RE.test(rawFecha) ? {fecha: rawFecha} : {}),
        params,
    };
}

export function formatUrlSearch(input: FormatClubUrlInput): string {
    const query = new URLSearchParams();
    query.set('vista', input.vista);
    if (input.club !== undefined && input.club !== '') {
        query.set('club', input.club);
    }
    if (input.fecha !== undefined && input.fecha !== '') {
        query.set('fecha', input.fecha);
    }
    if (input.params) {
        for (const [key, value] of Object.entries(input.params)) {
            if (key === 'vista' || key === 'club' || key === 'fecha' || value === undefined || value === '') {
                continue;
            }
            query.set(key, value);
        }
    }
    return `?${query.toString()}`;
}

export function vistaHref(
    vista: VistaId,
    options: {
        readonly club?: string | undefined;
        readonly fecha?: string | undefined;
        readonly params?: Readonly<Record<string, string | undefined>> | undefined;
    } = {},
): string {
    return formatUrlSearch({
        vista,
        club: options.club,
        fecha: options.fecha,
        params: options.params,
    });
}
