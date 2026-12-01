import {createAgendaEditHooks} from './agenda-edit.js';
import {createAgendaView, type AgendaInteractionHooks} from './agenda.js';
import {ApiRequestError, createApiClient, type ApiClient, type AuthSession, type ReservationWindow} from './api.js';
import {renderAuthView} from './auth.js';
import {createConfigView} from './config-view.js';
import {createNavWidget, type NavWidgetOptions} from '../../front-shared/dist/nav.js';
import {formatUrlSearch, parseUrlState, vistaHref, type ClubUrlState} from './url-state.js';
import {
    createViewRegistry,
    type ClubEncargado,
    type ClubViewDefinition,
    type ViewCleanup,
} from './views.js';

export type ClubesAppOptions = {
    readonly api?: ApiClient;
    readonly views?: readonly ClubViewDefinition[];
    readonly agendaHooks?: AgendaInteractionHooks;
};

export type ClubesAppController = {
    readonly destroy: () => void;
    readonly navigate: (href: string, options?: {readonly replace?: boolean}) => void;
};

export function createClubesApp(root: HTMLElement, options: ClubesAppOptions = {}): ClubesAppController {
    let draftUsername = '';
    let activeCleanup: ViewCleanup | null = null;
    let cachedClubs: readonly ClubEncargado[] | null = null;
    let cachedWindow: ReservationWindow | null = null;
    let loadController: AbortController | null = null;

    const api = options.api ?? createApiClient({
        onSessionExpired: () => {
            cachedClubs = null;
            cachedWindow = null;
            render();
        },
    });

    const agendaView = createAgendaView(options.agendaHooks ?? createAgendaEditHooks(api));
    const configView = createConfigView();
    const registry = createViewRegistry([agendaView, configView], options.views);
    const allowedVistas = registry.list.map(v => v.id);
    let urlState: ClubUrlState = parseUrlState(window.location.search, allowedVistas);

    function runCleanup(): void {
        if (loadController !== null) {
            loadController.abort();
            loadController = null;
        }
        if (activeCleanup !== null) {
            const fn = activeCleanup;
            activeCleanup = null;
            fn();
        }
    }

    function syncInitialUrl(): void {
        const canonical = formatUrlSearch({
            vista: urlState.vista,
            club: urlState.club,
            fecha: urlState.fecha,
            params: urlState.params,
        });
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
        urlState = parseUrlState(window.location.search, allowedVistas);
        render();
    }

    function handleAuthenticated(session: AuthSession): void {
        draftUsername = session.user.usuario;
        cachedClubs = null;
        cachedWindow = null;
        render();
    }

    function createAppNav(navOptions: NavWidgetOptions): HTMLAnchorElement {
        return createNavWidget(navOptions);
    }

    function buildTopBar(
        usuario: string,
        clubs: readonly ClubEncargado[],
        activeClub: ClubEncargado | null,
        activeFecha: string | null,
    ): HTMLElement {
        const topbar = document.createElement('header');
        topbar.className = 'e-topbar';

        const brand = document.createElement('span');
        brand.className = 'e-brand';
        brand.textContent = 'Pádel · Clubes';

        const viewsNav = document.createElement('nav');
        viewsNav.className = 'e-views';
        viewsNav.setAttribute('aria-label', 'Vistas');
        if (activeClub !== null && activeFecha !== null) {
            for (const view of registry.list) {
                viewsNav.append(createAppNav({
                    href: vistaHref(view.id, {club: activeClub.club, fecha: activeFecha}),
                    label: view.label,
                    active: view.id === urlState.vista,
                    className: 'e-nav-pill',
                    dataset: {vista: view.id},
                    onNavigate: href => navigate(href),
                }));
            }
        }

        topbar.append(brand, viewsNav);

        if (clubs.length > 1 && activeClub !== null && activeFecha !== null) {
            const clubsNav = document.createElement('nav');
            clubsNav.className = 'e-clubs';
            clubsNav.setAttribute('aria-label', 'Elegir Club');
            clubsNav.dataset['clubSwitcher'] = '';
            for (const club of clubs) {
                clubsNav.append(createAppNav({
                    href: vistaHref(urlState.vista, {club: club.club, fecha: activeFecha}),
                    label: club.nombre,
                    active: club.club === activeClub.club,
                    className: 'e-nav-pill',
                    dataset: {clubSwitch: club.club},
                    onNavigate: href => navigate(href),
                }));
            }
            topbar.append(clubsNav);
        }

        const sessionBar = document.createElement('div');
        sessionBar.className = 'e-session';

        const userBadge = document.createElement('span');
        userBadge.className = 'e-session-user';
        userBadge.dataset['sessionUser'] = '';
        userBadge.textContent = usuario;

        const logoutBtn = document.createElement('button');
        logoutBtn.type = 'button';
        logoutBtn.className = 'e-btn-logout';
        logoutBtn.dataset['logout'] = '';
        logoutBtn.textContent = 'Salir';
        logoutBtn.addEventListener('click', () => {
            logoutBtn.disabled = true;
            void api.logout()
                .catch((error: unknown) => {
                    if (!(error instanceof ApiRequestError && error.status === 401)) {
                        console.warn('No se pudo cerrar sesión en el servidor:', error);
                    }
                })
                .finally(() => {
                    cachedClubs = null;
                    cachedWindow = null;
                    render();
                });
        });

        sessionBar.append(userBadge, logoutBtn);
        topbar.append(sessionBar);
        return topbar;
    }

    function renderAuthenticated(clubs: readonly ClubEncargado[], windowRange: ReservationWindow): void {
        const user = api.getUser();
        if (user === null) {
            render();
            return;
        }

        if (clubs.length === 0) {
            const emptyBox = document.createElement('main');
            emptyBox.className = 'e-app';
            const card = document.createElement('section');
            card.className = 'e-empty-card';
            card.dataset['noClubs'] = '';
            const h2 = document.createElement('h2');
            h2.textContent = 'Sin Clubes asignados';
            const p = document.createElement('p');
            p.textContent = 'Tu Usuario no figura como Encargado de ningún Club.';
            card.append(h2, p);
            emptyBox.append(card);
            root.replaceChildren(buildTopBar(user.usuario, [], null, null), emptyBox);
            return;
        }

        const activeClub = clubs.find(c => c.club === urlState.club) ?? clubs[0]!;
        const activeFecha = urlState.fecha ?? windowRange.desde;

        const canonical = formatUrlSearch({
            vista: urlState.vista,
            club: activeClub.club,
            fecha: activeFecha,
            params: urlState.params,
        });
        if (window.location.search !== canonical) {
            window.history.replaceState(null, '', canonical);
            urlState = parseUrlState(window.location.search, allowedVistas);
        }

        const main = document.createElement('main');
        const viewDef = registry.byId[urlState.vista] ?? agendaView;
        const cleanup = viewDef.render(main, {
            api,
            user,
            clubs,
            activeClub,
            activeFecha,
            window: windowRange,
            urlState,
            navigate,
            createNav: createAppNav,
            reload: () => {
                cachedClubs = null;
                cachedWindow = null;
                render();
            },
        });
        if (typeof cleanup === 'function') {
            activeCleanup = cleanup;
        }

        root.replaceChildren(buildTopBar(user.usuario, clubs, activeClub, activeFecha), main);
    }

    function render(): void {
        runCleanup();
        root.replaceChildren();

        const user = api.getUser();
        if (user === null) {
            root.append(renderAuthView({
                api,
                initialUsername: draftUsername,
                onUsernameChange: value => { draftUsername = value; },
                onAuthenticated: handleAuthenticated,
            }));
            return;
        }

        if (cachedClubs !== null && cachedWindow !== null) {
            renderAuthenticated(cachedClubs, cachedWindow);
            return;
        }

        const loadingMain = document.createElement('main');
        loadingMain.className = 'e-app';
        const loadingMsg = document.createElement('p');
        loadingMsg.className = 'e-pop-meta';
        loadingMsg.textContent = 'Cargando Clubes...';
        loadingMain.append(loadingMsg);
        root.replaceChildren(buildTopBar(user.usuario, [], null, null), loadingMain);

        const controller = new AbortController();
        loadController = controller;

        void Promise.all([
            api.callProcedure<readonly ClubEncargado[]>('mis_clubes', {}, controller.signal),
            api.getReservationWindow(controller.signal),
        ])
            .then(([clubs, windowRange]) => {
                if (controller.signal.aborted) return;
                cachedClubs = clubs;
                cachedWindow = windowRange;
                renderAuthenticated(clubs, windowRange);
            })
            .catch((error: unknown) => {
                if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
                    return;
                }
                const err = document.createElement('p');
                err.className = 'e-err';
                err.dataset['clubsLoadError'] = '';
                err.textContent = error instanceof ApiRequestError
                    ? error.message
                    : 'No se pudieron cargar tus Clubes.';
                loadingMain.replaceChildren(err);
            });
    }

    const onPopState = (): void => {
        urlState = parseUrlState(window.location.search, allowedVistas);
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
    createClubesApp(mountRoot);
}
