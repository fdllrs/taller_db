import {
    ApiRequestError,
    createBaseApiClient,
    type ApiClientOptions,
    type ApiErrorBody,
    type ApiProblem,
    type AuthSession,
    type AuthenticatedUser,
    type FetchLike,
    type ReservationWindow,
} from '../../front-shared/dist/api.js';

export {
    ApiRequestError,
    type ApiClientOptions,
    type ApiErrorBody,
    type ApiProblem,
    type AuthSession,
    type AuthenticatedUser,
    type FetchLike,
    type ReservationWindow,
};

export type ApiClient = {
    readonly getSession: () => AuthSession | null;
    readonly getUser: () => AuthenticatedUser | null;
    readonly isAuthenticated: () => boolean;
    readonly clearSession: () => void;
    readonly register: (usuario: string, contrasena: string) => Promise<AuthSession>;
    readonly login: (usuario: string, contrasena: string) => Promise<AuthSession>;
    readonly logout: () => Promise<void>;
    readonly callProcedure: <TResult>(
        name: string,
        params?: Readonly<Record<string, unknown>>,
        signal?: AbortSignal,
    ) => Promise<TResult>;
    readonly getReservationWindow: (signal?: AbortSignal) => Promise<ReservationWindow>;
};

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
    const base = createBaseApiClient(options);
    return {
        getSession: base.getSession,
        getUser: base.getUser,
        isAuthenticated: base.isAuthenticated,
        clearSession: base.clearSession,
        register: (usuario, contrasena) => base.authenticate('/api/auth/register', usuario, contrasena),
        login: base.login,
        logout: base.logout,
        callProcedure: base.callProcedure,
        getReservationWindow: base.getReservationWindow,
    };
}
