import {ApiRequestError, type ApiClient, type AuthSession} from './api.js';

export type AuthViewOptions = {
    readonly api: ApiClient;
    readonly initialUsername?: string;
    readonly onUsernameChange?: (username: string) => void;
    readonly onAuthenticated: (session: AuthSession) => void;
};

export function renderAuthView(options: AuthViewOptions): HTMLElement {
    const {api, onAuthenticated} = options;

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
    subtitle.className = 'auth-sub';
    subtitle.textContent = 'Front de Clubes';

    const form = document.createElement('form');
    form.className = 'auth-form';
    form.dataset['authForm'] = 'login';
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
    userInput.placeholder = 'enc_palermo';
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
    passInput.autocomplete = 'current-password';
    passInput.placeholder = '••••••••••••';
    passField.append(passLabel, passInput);

    const errorEl = document.createElement('p');
    errorEl.className = 'e-err';
    errorEl.setAttribute('role', 'alert');
    errorEl.dataset['authError'] = '';
    errorEl.hidden = true;

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'e-btn e-go';
    submit.dataset['authSubmit'] = '';
    submit.textContent = 'Entrar';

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
        submit.textContent = 'Entrando…';

        void api.login(userInput.value, passInput.value)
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
                submit.textContent = 'Entrar';
            });
    });

    form.append(userField, passField, errorEl, submit);
    card.append(heading, subtitle, form);
    shell.append(card);
    return shell;
}
