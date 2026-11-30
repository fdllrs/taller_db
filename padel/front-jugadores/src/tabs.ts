import type {ApiClient, AuthenticatedUser} from './api.js';
import {createClubesTab} from './clubes.js';
import type {NavWidgetOptions} from './nav.js';
import type {PlayerUrlState, TabId} from './url-state.js';

export type FreeBlockSelection = {
    readonly club: string;
    readonly nombreClub: string;
    readonly cancha: number;
    readonly nombreCancha: string;
    readonly fecha: string;
    readonly horaInicio: string;
    readonly bloques: number;
};

export type TabContext = {
    readonly api: ApiClient;
    readonly user: AuthenticatedUser;
    readonly urlState: PlayerUrlState;
    readonly navigate: (href: string, options?: {readonly replace?: boolean}) => void;
    readonly createNav: (options: NavWidgetOptions) => HTMLAnchorElement;
    readonly onSelectFreeBlock?: (selection: FreeBlockSelection) => void;
};

export type TabCleanup = () => void;

export type TabDefinition = {
    readonly id: TabId;
    readonly label: string;
    readonly render: (container: HTMLElement, context: TabContext) => void | TabCleanup;
};

export type TabRegistry = Readonly<Record<TabId, TabDefinition>>;

function renderEmptyShell(container: HTMLElement, tabId: TabId, headingText: string, messageText: string): void {
    const heading = document.createElement('h1');
    heading.textContent = headingText;

    const card = document.createElement('section');
    card.className = 'card empty-state';
    card.dataset['emptyTab'] = tabId;

    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = messageText;

    card.append(message);
    container.append(heading, card);
}

export const defaultTabs: TabRegistry = {
    partidas: {
        id: 'partidas',
        label: 'Partidas',
        render: container => {
            renderEmptyShell(container, 'partidas', 'Partidas', 'Todavía no hay Partidas abiertas para mostrar.');
        },
    },
    clubes: createClubesTab(),
    'mis-reservas': {
        id: 'mis-reservas',
        label: 'Mis reservas',
        render: container => {
            renderEmptyShell(container, 'mis-reservas', 'Mis reservas', 'Todavía no tenés Reservas ni Partidas.');
        },
    },
};

export function createTabRegistry(overrides: Partial<TabRegistry> = {}): TabRegistry {
    return {
        partidas: overrides.partidas ?? defaultTabs.partidas,
        clubes: overrides.clubes ?? defaultTabs.clubes,
        'mis-reservas': overrides['mis-reservas'] ?? defaultTabs['mis-reservas'],
    };
}
