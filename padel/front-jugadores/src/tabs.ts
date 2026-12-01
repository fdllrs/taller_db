import type {ApiClient, AuthenticatedUser} from './api.js';
import type {BookingSheetCourtOption} from './booking-sheet.js';
import {createClubesTab} from './clubes.js';
import {createMisReservasTab} from './mis-reservas.js';
import type {NavWidgetOptions} from '../../front-shared/dist/nav.js';
import {createPartidasTab} from './partidas.js';
import {createSearchFlowState, mountSearchFlow} from './search-flow.js';
import type {PlayerUrlState, TabId} from './url-state.js';

export type ReservationKeyHook = {
    readonly club: string;
    readonly cancha: number;
    readonly fecha: string;
    readonly hora_inicio: string;
};

export type FreeBlockSelection = {
    readonly club: string;
    readonly nombreClub: string;
    readonly cancha: number;
    readonly nombreCancha: string;
    readonly fecha: string;
    readonly horaInicio: string;
    readonly bloques: number;
    readonly freeCanchas?: readonly BookingSheetCourtOption[];
};

export type TabContext = {
    readonly api: ApiClient;
    readonly user: AuthenticatedUser;
    readonly urlState: PlayerUrlState;
    readonly navigate: (href: string, options?: {readonly replace?: boolean}) => void;
    readonly createNav: (options: NavWidgetOptions) => HTMLAnchorElement;
    readonly onSelectFreeBlock?: (selection: FreeBlockSelection) => void;
    readonly onOpenPartida?: (reserva: ReservationKeyHook) => Promise<void> | void;
    readonly onLeavePartida?: (partida: ReservationKeyHook) => Promise<void> | void;
};

export type TabCleanup = () => void;

export type TabDefinition = {
    readonly id: TabId;
    readonly label: string;
    readonly render: (container: HTMLElement, context: TabContext) => void | TabCleanup;
};

export type TabRegistry = Readonly<Record<TabId, TabDefinition>>;

function createDefaultPartidasTab(): TabDefinition {
    const searchState = createSearchFlowState();
    return createPartidasTab({
        renderTopSlot: (topSlot, context) => {
            const search = mountSearchFlow(topSlot, {
                api: context.api,
                state: searchState,
                ...(context.onSelectFreeBlock !== undefined
                    ? {onSelectFreeBlock: context.onSelectFreeBlock}
                    : {}),
            });
            return () => {
                search.destroy();
            };
        },
    });
}

export const defaultTabs: TabRegistry = {
    partidas: createDefaultPartidasTab(),
    clubes: createClubesTab(),
    'mis-reservas': createMisReservasTab(),
};

export function createTabRegistry(overrides: Partial<TabRegistry> = {}): TabRegistry {
    return {
        partidas: overrides.partidas ?? createDefaultPartidasTab(),
        clubes: overrides.clubes ?? defaultTabs.clubes,
        'mis-reservas': overrides['mis-reservas'] ?? defaultTabs['mis-reservas'],
    };
}
