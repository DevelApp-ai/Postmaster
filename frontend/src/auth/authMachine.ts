import { createMachine, assign } from 'xstate';

/**
 * The authenticated session of the SPA (M11 app-shell part, TDS v2.0 §4.5).
 * The token is the Zitadel access token the BFF validates on every call.
 */
export interface AuthSession {
  token: string;
  userId: string | null;
  userName: string | null;
}

/**
 * Environment operations the auth machine delegates to: the Zitadel PKCE
 * flow plus browser storage in the app, stubs in unit tests. The adapter
 * owns all side effects so the machine stays declarative.
 */
export interface AuthAdapter {
  /** Creates a fresh PKCE authorization request (authorize URL + pair). */
  createAuthorizationRequest(): Promise<{
    authorizationUrl: string;
    state: string;
    codeVerifier: string;
  }>;
  /** Persists the PKCE pair across the OIDC redirect. */
  savePkcePair(state: string, codeVerifier: string): void;
  /** Reads the persisted PKCE pair; null when absent. */
  loadPkcePair(): { state: string; codeVerifier: string } | null;
  /** Clears the persisted PKCE pair once consumed. */
  clearPkcePair(): void;
  /** Exchanges the authorization code for tokens and returns the session. */
  exchangeCode(code: string, codeVerifier: string): Promise<AuthSession>;
  /** Persists the session across reloads; null signs the session out. */
  saveSession(session: AuthSession | null): void;
  /** Reads the persisted session; null when signed out. */
  restoreSession(): AuthSession | null;
}

/** Context of the auth machine. */
export interface AuthContext {
  session: AuthSession | null;
  authorizationUrl: string | null;
  codeVerifier: string | null;
  error: string | null;
}

/**
 * Events driving the auth machine (M11 app-shell part, TDS v2.0 §4.5).
 * RESTORE boots a persisted session; LOGIN starts the Zitadel PKCE flow;
 * CODE_RECEIVED continues it from the redirect callback; LOGIN_DEV_TOKEN
 * enters a development session without an identity provider; LOGOUT signs
 * the session out.
 */
export type AuthEvent =
  | { type: 'RESTORE'; session: AuthSession }
  | { type: 'LOGIN' }
  | { type: 'CODE_RECEIVED'; code: string; state: string }
  | { type: 'CALLBACK_ERROR'; message: string }
  | { type: 'LOGIN_DEV_TOKEN'; session: AuthSession }
  | { type: 'LOGOUT' };

/**
 * Creates the XState machine owning the login lifecycle (M11, TDS v2.0
 * §4.5): anonymous -LOGIN-> creatingRequest -> redirecting (the provider
 * navigates to Zitadel), then on boot anonymous -CODE_RECEIVED-> completing
 * -> authenticated, with loginError states for request/exchange failures
 * and a retryable path back through LOGIN.
 */
export function createAuthMachine(adapter: AuthAdapter) {
  return createMachine<AuthContext, AuthEvent>(
    {
      id: 'auth',
      initial: 'anonymous',
      context: {
        session: null,
        authorizationUrl: null,
        codeVerifier: null,
        error: null,
      },
      states: {
        anonymous: {
          on: {
            RESTORE: {
              target: 'authenticated',
              actions: assign({
                session: (_, event) => event.session,
                error: (_, __) => null,
              }),
            },
            LOGIN: 'creatingRequest',
            LOGIN_DEV_TOKEN: {
              target: 'authenticated',
              actions: [
                (_context, event) => adapter.saveSession(event.session),
                assign({
                  session: (_, event) => event.session,
                  error: (_, __) => null,
                }),
              ],
            },
            // State verified first: a callback with the persisted state
            // continues the PKCE flow, anything else is a rejected callback.
            CODE_RECEIVED: [
              {
                target: 'completing',
                cond: (_context, event) => {
                  const pair = adapter.loadPkcePair();
                  return pair !== null && pair.state === event.state;
                },
                actions: assign({
                  codeVerifier: (_context, event) => {
                    const pair = adapter.loadPkcePair();
                    return pair !== null && pair.state === event.state
                      ? pair.codeVerifier
                      : null;
                  },
                  error: (_, __) => null,
                }),
              },
              {
                target: 'loginError',
                actions: assign({
                  error: () => 'Authorization callback state mismatch',
                }),
              },
            ],
            CALLBACK_ERROR: {
              target: 'loginError',
              actions: assign({ error: (_, event) => event.message }),
            },
          },
        },
        creatingRequest: {
          invoke: {
            src: () => adapter.createAuthorizationRequest(),
            onDone: {
              target: 'redirecting',
              actions: [
                (_context, event) =>
                  adapter.savePkcePair(event.data.state, event.data.codeVerifier),
                assign({
                  authorizationUrl: (_, event) => event.data.authorizationUrl,
                  codeVerifier: (_, event) => event.data.codeVerifier,
                  error: (_, __) => null,
                }),
              ],
            },
            onError: {
              target: 'loginError',
              actions: assign({
                error: (_, event) => String((event.data as Error)?.message ?? event.data),
              }),
            },
          },
        },
        // The provider navigates to authorizationUrl; the SPA boots fresh on
        // the redirect callback, so this state is terminal for the session.
        redirecting: {},
        completing: {
          invoke: {
            src: (context, event) => {
              if (event.type !== 'CODE_RECEIVED' || context.codeVerifier === null) {
                return Promise.reject(new Error('Missing PKCE code_verifier'));
              }
              return adapter.exchangeCode(event.code, context.codeVerifier);
            },
            onDone: {
              target: 'authenticated',
              actions: [
                (_context, event) => {
                  adapter.saveSession(event.data);
                  adapter.clearPkcePair();
                },
                assign({
                  session: (_, event) => event.data,
                  codeVerifier: (_, __) => null,
                  error: (_, __) => null,
                }),
              ],
            },
            onError: {
              target: 'loginError',
              actions: [
                (_context, __event) => adapter.clearPkcePair(),
                assign({
                  error: (_, event) => String((event.data as Error)?.message ?? event.data),
                  codeVerifier: (_, __) => null,
                }),
              ],
            },
          },
        },
        loginError: {
          on: {
            LOGIN: 'creatingRequest',
            LOGIN_DEV_TOKEN: {
              target: 'authenticated',
              actions: [
                (_context, event) => adapter.saveSession(event.session),
                assign({
                  session: (_, event) => event.session,
                  error: (_, __) => null,
                }),
              ],
            },
            CALLBACK_ERROR: {
              actions: assign({ error: (_, event) => event.message }),
            },
          },
        },
        authenticated: {
          on: {
            LOGOUT: {
              target: 'anonymous',
              actions: [
                (_context, __event) => adapter.saveSession(null),
                assign({
                  session: (_, __) => null,
                  authorizationUrl: (_, __) => null,
                  codeVerifier: (_, __) => null,
                  error: (_, __) => null,
                }),
              ],
            },
            // Token expiry is surfaced by the BFF (401); re-login starts a
            // fresh PKCE request without losing the stored session first.
            LOGIN: 'creatingRequest',
          },
        },
      },
    },
  );
}
