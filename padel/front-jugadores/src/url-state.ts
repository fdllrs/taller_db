export const TABS = ['partidas', 'clubes', 'mis-reservas'] as const;
export type TabId = (typeof TABS)[number];
export const DEFAULT_TAB: TabId = 'partidas';

export const AUTH_MODES = ['login', 'register'] as const;
export type AuthMode = (typeof AUTH_MODES)[number];
export const DEFAULT_AUTH_MODE: AuthMode = 'login';

export type PlayerUrlState = {
    readonly tab: TabId;
    readonly authMode: AuthMode;
    readonly params: Readonly<Record<string, string>>;
};

export type FormatUrlInput = {
    readonly tab: TabId;
    readonly authMode?: AuthMode;
    readonly params?: Readonly<Record<string, string | undefined>>;
};

export function isTabId(value: string): value is TabId {
    return (TABS as readonly string[]).includes(value);
}

export function parseUrlState(search: string): PlayerUrlState {
    const query = new URLSearchParams(search);
    const rawTab = query.get('tab');
    const tab: TabId = rawTab !== null && isTabId(rawTab) ? rawTab : DEFAULT_TAB;
    const rawMode = query.get('modo');
    const authMode: AuthMode = rawMode === 'registro' ? 'register' : DEFAULT_AUTH_MODE;
    const params: Record<string, string> = {};
    for (const [key, value] of query.entries()) {
        if (key === 'tab' || key === 'modo') continue;
        params[key] = value;
    }
    return {tab, authMode, params};
}

export function formatUrlSearch(input: FormatUrlInput): string {
    const query = new URLSearchParams();
    query.set('tab', input.tab);
    if (input.authMode === 'register') {
        query.set('modo', 'registro');
    }
    if (input.params) {
        for (const [key, value] of Object.entries(input.params)) {
            if (key === 'tab' || key === 'modo' || value === undefined || value === '') continue;
            query.set(key, value);
        }
    }
    return `?${query.toString()}`;
}

export function tabHref(tab: TabId, extraParams?: Readonly<Record<string, string | undefined>>): string {
    return formatUrlSearch(extraParams === undefined ? {tab} : {tab, params: extraParams});
}

export function authModeHref(
    mode: AuthMode,
    tab: TabId,
    extraParams?: Readonly<Record<string, string | undefined>>,
): string {
    return formatUrlSearch(
        extraParams === undefined ? {tab, authMode: mode} : {tab, authMode: mode, params: extraParams},
    );
}
