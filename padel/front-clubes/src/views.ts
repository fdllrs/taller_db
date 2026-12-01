import type {ApiClient, AuthenticatedUser, ReservationWindow} from './api.js';
import type {NavWidgetOptions} from '../../front-shared/dist/nav.js';
import type {ClubUrlState, VistaId} from './url-state.js';

export type ClubEncargado = {
    readonly club: string;
    readonly nombre: string;
};

export type ViewCleanup = () => void;

export type ClubViewContext = {
    readonly api: ApiClient;
    readonly user: AuthenticatedUser;
    readonly clubs: readonly ClubEncargado[];
    readonly activeClub: ClubEncargado;
    readonly activeFecha: string;
    readonly window: ReservationWindow;
    readonly urlState: ClubUrlState;
    readonly navigate: (href: string, options?: {readonly replace?: boolean}) => void;
    readonly createNav: (options: NavWidgetOptions) => HTMLAnchorElement;
    readonly reload: () => void;
};

export type ClubViewDefinition = {
    readonly id: VistaId;
    readonly label: string;
    readonly render: (container: HTMLElement, context: ClubViewContext) => ViewCleanup | void;
};

export type ViewRegistry = {
    readonly list: readonly ClubViewDefinition[];
    readonly byId: Readonly<Record<string, ClubViewDefinition>>;
};

export function createViewRegistry(
    defaultViews: readonly ClubViewDefinition[],
    extraViews: readonly ClubViewDefinition[] = [],
): ViewRegistry {
    const byId: Record<string, ClubViewDefinition> = {};
    const order: string[] = [];
    for (const view of [...defaultViews, ...extraViews]) {
        if (!(view.id in byId)) {
            order.push(view.id);
        }
        byId[view.id] = view;
    }
    return {
        list: order.map(id => byId[id]!),
        byId,
    };
}
