import {ApiRequestError, createApiClient, type ApiClient, type AuthSession} from './api.js';
import {renderAuthView} from './auth.js';
import {openBookingSheet, type BookingSheetController} from './booking-sheet.js';
import {createNavWidget, type NavWidgetOptions} from '../../front-shared/dist/nav.js';
import {
    createTabRegistry,
    type FreeBlockSelection,
    type ReservationKeyHook,
    type TabCleanup,
    type TabRegistry,
} from './tabs.js';
import {formatUrlSearch, parseUrlState, tabHref, TABS, type PlayerUrlState} from './url-state.js';

export type PlayersAppOptions = {
    readonly api?: ApiClient;
    readonly tabs?: Partial<TabRegistry>;
    readonly onSelectFreeBlock?: (selection: FreeBlockSelection) => void;
    readonly onOpenPartida?: (reserva: ReservationKeyHook) => Promise<void> | void;
    readonly onLeavePartida?: (partida: ReservationKeyHook) => Promise<void> | void;
};

export type PlayersAppController = {
    readonly destroy: () => void;
    readonly navigate: (href: string, options?: {readonly replace?: boolean}) => void;
};

export function createPlayersApp(root: HTMLElement, options: PlayersAppOptions = {}): PlayersAppController {
    const tabs = createTabRegistry(options.tabs);
    let urlState: PlayerUrlState = parseUrlState(window.location.search);
    let draftUsername = '';
    let activeCleanup: TabCleanup | null = null;
    let activeSheet: BookingSheetController | null = null;

    const api = options.api ?? createApiClient({
        onSessionExpired: () => {
            render();
        },
    });

    function runCleanup(): void {
        if (activeSheet !== null) {
            const sheet = activeSheet;
            activeSheet = null;
            sheet.close();
        }
        if (activeCleanup !== null) {
            const fn = activeCleanup;
            activeCleanup = null;
            fn();
        }
    }

    function syncInitialUrl(): void {
        const canonical = formatUrlSearch(urlState);
        if (window.location.search !== canonical) {
            window.history.replaceState(null, '', canonical);
        }
    }

    function navigate(href: string, navOptions: {readonly replace?: boolean} = {}): void {
        const nextUrl = new URL(href, window.location.href);
        const nextSearch = nextUrl.search;
        if (navOptions.replace) {
            window.history.replaceState(null, '', nextSearch);
        } else if (nextSearch !== window.location.search) {
            window.history.pushState(null, '', nextSearch);
        }
        urlState = parseUrlState(window.location.search);
        render();
    }

    function handleAuthenticated(session: AuthSession): void {
        draftUsername = session.user.usuario;
        const cleanSearch = formatUrlSearch({
            tab: urlState.tab,
            params: urlState.params,
        });
        if (window.location.search !== cleanSearch) {
            window.history.replaceState(null, '', cleanSearch);
        }
        urlState = parseUrlState(window.location.search);
        render();
    }

    function createAppNav(navOptions: NavWidgetOptions): HTMLAnchorElement {
        return createNavWidget(navOptions);
    }

    function render(): void {
        runCleanup();
        root.replaceChildren();

        const user = api.getUser();
        if (user === null) {
            const authShell = document.createElement('div');
            authShell.className = 'app app-auth';
            authShell.append(renderAuthView({
                api,
                mode: urlState.authMode,
                urlState,
                initialUsername: draftUsername,
                onUsernameChange: value => { draftUsername = value; },
                onNavigate: href => navigate(href),
                onAuthenticated: handleAuthenticated,
            }));
            root.append(authShell);
            return;
        }

        const app = document.createElement('div');
        app.className = 'app';

        const header = document.createElement('header');
        header.className = 'app-header';

        const brand = document.createElement('span');
        brand.className = 'brand';
        brand.textContent = 'Pádel';

        const sessionBar = document.createElement('div');
        sessionBar.className = 'session';

        const userBadge = document.createElement('span');
        userBadge.className = 'session-user';
        userBadge.dataset['sessionUser'] = '';
        userBadge.textContent = user.usuario;

        const logoutButton = document.createElement('button');
        logoutButton.type = 'button';
        logoutButton.className = 'btn-logout';
        logoutButton.dataset['logout'] = '';
        logoutButton.textContent = 'Salir';
        logoutButton.addEventListener('click', () => {
            logoutButton.disabled = true;
            void api.logout()
                .catch((error: unknown) => {
                    if (!(error instanceof ApiRequestError && error.status === 401)) {
                        console.warn('No se pudo cerrar sesión en el servidor:', error);
                    }
                })
                .finally(() => {
                    render();
                });
        });

        sessionBar.append(userBadge, logoutButton);
        header.append(brand, sessionBar);

        const scroll = document.createElement('main');
        scroll.className = 'scroll';

        const page = document.createElement('div');
        page.className = 'page';
        page.dataset['tabPanel'] = urlState.tab;

        const overlayHost = document.createElement('div');
        overlayHost.dataset['overlayHost'] = '';

        const handleOpenPartida = options.onOpenPartida ?? (async (reserva: ReservationKeyHook) => {
            await api.callProcedure('abrir_partida', {
                club: reserva.club,
                cancha: reserva.cancha,
                fecha: reserva.fecha,
                hora_inicio: reserva.hora_inicio,
            });
        });

        const handleLeavePartida = options.onLeavePartida ?? (async (partida: ReservationKeyHook) => {
            await api.callProcedure('salir', {
                club: partida.club,
                cancha: partida.cancha,
                fecha: partida.fecha,
                hora_inicio: partida.hora_inicio,
            });
        });

        const handleSelectFreeBlock = options.onSelectFreeBlock ?? ((selection: FreeBlockSelection) => {
            activeSheet?.close();
            activeSheet = openBookingSheet(overlayHost, {
                api,
                request: selection,
                onOpenPartida: handleOpenPartida,
                onClose: result => {
                    activeSheet = null;
                    if (result.reserved) {
                        navigate(tabHref('partidas'));
                    }
                },
            });
        });

        const currentTab = tabs[urlState.tab];
        const cleanup = currentTab.render(page, {
            api,
            user,
            urlState,
            navigate,
            createNav: createAppNav,
            onSelectFreeBlock: handleSelectFreeBlock,
            onOpenPartida: handleOpenPartida,
            onLeavePartida: handleLeavePartida,
        });
        if (typeof cleanup === 'function') {
            activeCleanup = cleanup;
        }
        scroll.append(page);

        const nav = document.createElement('nav');
        nav.className = 'tabs';
        nav.setAttribute('aria-label', 'Secciones');

        for (const tabId of TABS) {
            const definition = tabs[tabId];
            nav.append(createNavWidget({
                href: tabHref(definition.id),
                label: definition.label,
                active: definition.id === urlState.tab,
                className: 'tab-link',
                dataset: {tab: definition.id},
                onNavigate: href => navigate(href),
            }));
        }

        app.append(header, scroll, nav, overlayHost);
        root.append(app);
    }

    const onPopState = (): void => {
        urlState = parseUrlState(window.location.search);
        render();
    };
    window.addEventListener('popstate', onPopState);

    syncInitialUrl();
    render();

    return {
        navigate,
        destroy: () => {
            runCleanup();
            window.removeEventListener('popstate', onPopState);
            root.replaceChildren();
        },
    };
}

const mountRoot = typeof document !== 'undefined' ? document.getElementById('app') : null;
if (mountRoot !== null) {
    createPlayersApp(mountRoot);
}
