import {ApiRequestError, type ApiClient, type AuthSession} from './api.js';
import {createNavWidget} from '../../front-shared/dist/nav.js';
import {authModeHref, type AuthMode, type PlayerUrlState} from './url-state.js';

export type AuthViewOptions = {
    readonly api: ApiClient;
    readonly mode: AuthMode;
    readonly urlState: PlayerUrlState;
    readonly initialUsername?: string;
    readonly onUsernameChange?: (username: string) => void;
    readonly onNavigate: (href: string) => void;
    readonly onAuthenticated: (session: AuthSession) => void;
};

export function renderAuthView(options: AuthViewOptions): HTMLElement {
    const {api, mode, urlState, onNavigate, onAuthenticated} = options;
    const isRegister = mode === 'register';

    const shell = document.createElement('main');
    shell.className = 'auth-shell';

    const card = document.createElement('section');
    card.className = 'auth-card';
    card.setAttribute('aria-labelledby', 'auth-heading');

    const heading = document.createElement('h1');
    heading.id = 'auth-heading';
    heading.className = 'auth-brand';
    heading.textContent = 'Pádel';

    const subtitle = document.createElement('p');
    subtitle.className = 'muted auth-sub';
    subtitle.textContent = 'Front de Jugadores';

    const switcher = document.createElement('nav');
    switcher.className = 'seg auth-mode';
    switcher.setAttribute('aria-label', 'Acceso');

    const loginLink = createNavWidget({
        href: authModeHref('login', urlState.tab, urlState.params),
        label: 'Entrar',
        active: !isRegister,
        className: 'chip',
        dataset: {authMode: 'login'},
        onNavigate: href => onNavigate(href),
    });
    const registerLink = createNavWidget({
        href: authModeHref('register', urlState.tab, urlState.params),
        label: 'Registrarse',
        active: isRegister,
        className: 'chip',
        dataset: {authMode: 'register'},
        onNavigate: href => onNavigate(href),
    });
    switcher.append(loginLink, registerLink);

    const form = document.createElement('form');
    form.className = 'auth-form';
    form.dataset['authForm'] = mode;
    form.noValidate = true;

    const userField = document.createElement('label');
    userField.className = 'field';
    const userLabel = document.createElement('span');
    userLabel.textContent = 'Usuario';
    const userInput = document.createElement('input');
    userInput.name = 'usuario';
    userInput.type = 'text';
    userInput.autocomplete = 'username';
    userInput.autocapitalize = 'none';
    userInput.spellcheck = false;
    userInput.placeholder = 'tu_usuario';
    userInput.value = options.initialUsername ?? '';
    userInput.addEventListener('input', () => {
        options.onUsernameChange?.(userInput.value);
    });
    userField.append(userLabel, userInput);

    const passField = document.createElement('label');
    passField.className = 'field';
    const passLabel = document.createElement('span');
    passLabel.textContent = 'Contraseña';
    const passInput = document.createElement('input');
    passInput.name = 'contrasena';
    passInput.type = 'password';
    passInput.autocomplete = isRegister ? 'new-password' : 'current-password';
    passInput.placeholder = '••••••••••••';
    passField.append(passLabel, passInput);

    if (isRegister) {
        const hint = document.createElement('small');
        hint.className = 'hint';
        hint.textContent = 'Mínimo 12 caracteres.';
        passField.append(hint);
    }

    const errorEl = document.createElement('p');
    errorEl.className = 'err';
    errorEl.setAttribute('role', 'alert');
    errorEl.dataset['authError'] = '';
    errorEl.hidden = true;

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn go full';
    submit.dataset['authSubmit'] = '';
    const idleLabel = isRegister ? 'Crear usuario' : 'Entrar';
    const busyLabel = isRegister ? 'Creando usuario…' : 'Entrando…';
    submit.textContent = idleLabel;

    let submitting = false;
    form.addEventListener('submit', event => {
        event.preventDefault();
        if (submitting) return;
        submitting = true;
        errorEl.hidden = true;
        errorEl.textContent = '';
        userInput.disabled = true;
        passInput.disabled = true;
        submit.disabled = true;
        submit.textContent = busyLabel;

        const usuario = userInput.value;
        const contrasena = passInput.value;
        const action = isRegister ? api.register(usuario, contrasena) : api.login(usuario, contrasena);

        void action
            .then(session => {
                onAuthenticated(session);
            })
            .catch((error: unknown) => {
                errorEl.textContent = error instanceof ApiRequestError
                    ? error.message
                    : 'No se pudo conectar con el servidor.';
                errorEl.hidden = false;
            })
            .finally(() => {
                submitting = false;
                userInput.disabled = false;
                passInput.disabled = false;
                submit.disabled = false;
                submit.textContent = idleLabel;
            });
    });

    form.append(userField, passField, errorEl, submit);
    card.append(heading, subtitle, switcher, form);
    shell.append(card);
    return shell;
}
