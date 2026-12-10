export type AuthenticatedUser = {
    readonly id: string;
    readonly usuario: string;
};

export type AuthSession = {
    readonly token: string;
    readonly expiresIn: number;
    readonly user: AuthenticatedUser;
};

export type ReservationWindow = {
    readonly desde: string;
    readonly hasta: string;
};

export type ApiProblem = {
    readonly field: string | null;
    readonly messageKey: string;
    readonly severity: string;
    readonly details?: Readonly<Record<string, unknown>>;
};

export type ApiErrorBody = {
    readonly error: string;
    readonly problems?: readonly ApiProblem[];
    readonly codigo?: string;
};

export class ApiRequestError extends Error {
    readonly status: number;
    readonly codigo: string | undefined;
    readonly problems: readonly ApiProblem[];

    constructor(
        status: number,
        message: string,
        codigo?: string,
        problems: readonly ApiProblem[] = [],
    ) {
        super(message);
        this.name = 'ApiRequestError';
        this.status = status;
        this.codigo = codigo;
        this.problems = problems;
    }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ApiClientOptions = {
    readonly fetch?: FetchLike;
    readonly baseUrl?: string;
    readonly onSessionExpired?: () => void;
};

export type BaseApiClient = {
    readonly getSession: () => AuthSession | null;
    readonly getUser: () => AuthenticatedUser | null;
    readonly isAuthenticated: () => boolean;
    readonly clearSession: () => void;
    readonly login: (usuario: string, contrasena: string) => Promise<AuthSession>;
    readonly logout: () => Promise<void>;
    readonly callProcedure: <TResult>(
        name: string,
        params?: Readonly<Record<string, unknown>>,
        signal?: AbortSignal,
    ) => Promise<TResult>;
    readonly getReservationWindow: (signal?: AbortSignal) => Promise<ReservationWindow>;
    readonly authenticate: (path: string, usuario: string, contrasena: string) => Promise<AuthSession>;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isApiProblem(value: unknown): value is ApiProblem {
    return isRecord(value)
        && (typeof value['field'] === 'string' || value['field'] === null)
        && typeof value['messageKey'] === 'string'
        && typeof value['severity'] === 'string';
}

export async function parseErrorResponse(response: Response): Promise<ApiRequestError> {
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
        let parsed: unknown;
        try {
            parsed = await response.json();
        } catch {
            return new ApiRequestError(response.status, `Error del servidor (HTTP ${response.status}).`);
        }
        if (isRecord(parsed) && typeof parsed['error'] === 'string') {
            const codigo = typeof parsed['codigo'] === 'string' ? parsed['codigo'] : undefined;
            const problems = Array.isArray(parsed['problems']) ? parsed['problems'].filter(isApiProblem) : [];
            return new ApiRequestError(response.status, parsed['error'], codigo, problems);
        }
    }
    return new ApiRequestError(response.status, `Error del servidor (HTTP ${response.status}).`);
}

export function parseAuthSession(value: unknown): AuthSession {
    if (
        !isRecord(value)
        || typeof value['token'] !== 'string'
        || typeof value['expiresIn'] !== 'number'
        || !isRecord(value['user'])
        || typeof value['user']['id'] !== 'string'
        || typeof value['user']['usuario'] !== 'string'
    ) {
        throw new ApiRequestError(500, 'Respuesta de sesión inválida del servidor.');
    }
    return {
        token: value['token'],
        expiresIn: value['expiresIn'],
        user: {
            id: value['user']['id'],
            usuario: value['user']['usuario'],
        },
    };
}

export function createBaseApiClient(options: ApiClientOptions = {}): BaseApiClient {
    const fetchImpl: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const baseUrl = options.baseUrl ?? '';
    // La sesión se mantiene solo en memoria; recargar la página la limpia.
    let session: AuthSession | null = null;

    function clearSession(): void {
        session = null;
    }

    async function request(
        path: string,
        body: unknown,
        {authenticated, signal, method = 'POST'}: {authenticated: boolean; signal?: AbortSignal; method?: 'GET' | 'POST'},
    ): Promise<Response> {
        const headers: Record<string, string> = {};
        if (method === 'POST') {
            headers['Content-Type'] = 'application/json';
        }
        if (authenticated && session !== null) {
            headers['Authorization'] = `Bearer ${session.token}`;
        }
        const init: RequestInit = {
            method,
            headers,
            cache: 'no-store',
            ...(method === 'POST' ? {body: JSON.stringify(body)} : {}),
            ...(signal !== undefined ? {signal} : {}),
        };
        const response = await fetchImpl(`${baseUrl}${path}`, init);
        if (!response.ok) {
            if (response.status === 401 && authenticated) {
                clearSession();
                options.onSessionExpired?.();
            }
            throw await parseErrorResponse(response);
        }
        return response;
    }

    async function authenticate(path: string, usuario: string, contrasena: string): Promise<AuthSession> {
        const response = await request(path, {usuario, contrasena}, {authenticated: false});
        const next = parseAuthSession(await response.json());
        session = next;
        return next;
    }

    async function login(usuario: string, contrasena: string): Promise<AuthSession> {
        return authenticate('/api/auth/login', usuario, contrasena);
    }

    async function logout(): Promise<void> {
        if (session === null) return;
        try {
            await request('/api/auth/logout', {}, {authenticated: true});
        } finally {
            clearSession();
        }
    }

    async function callProcedure<TResult>(
        name: string,
        params: Readonly<Record<string, unknown>> = {},
        signal?: AbortSignal,
    ): Promise<TResult> {
        const response = await request(
            `/api/procedimientos/${encodeURIComponent(name)}`,
            params,
            signal === undefined ? {authenticated: true} : {authenticated: true, signal},
        );
        return await response.json() as TResult;
    }

    async function getReservationWindow(signal?: AbortSignal): Promise<ReservationWindow> {
        return callProcedure<ReservationWindow>('ventana_de_reserva', {}, signal);
    }

    return {
        getSession: () => session,
        getUser: () => session?.user ?? null,
        isAuthenticated: () => session !== null,
        clearSession,
        login,
        logout,
        callProcedure,
        getReservationWindow,
        authenticate,
    };
}
