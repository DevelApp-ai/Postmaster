import React, { useEffect, useMemo } from 'react';
import { useMachine } from '@xstate/react';
import {
  AuthAdapter,
  AuthSession,
  createAuthMachine,
} from './authMachine';
import {
  AuthorizationRequest,
  createAuthorizationRequest,
  decodeJwtClaims,
  exchangeCodeForTokens,
  OidcConfig,
  parseAuthorizationCallback,
  TokenSet,
} from './oidc';

/**
 * localStorage key of the persisted session (M11 app-shell part, TDS v2.0
 * §4.5). Everything the SPA sends to the BFF (schema gateway, hub) reads
 * the token through the auth context, never from this key directly.
 */
export const SESSION_STORAGE_KEY = 'postmaster.auth.session';

/** sessionStorage key of the PKCE pair persisted across the OIDC redirect. */
const PKCE_STORAGE_KEY = 'postmaster.auth.pkce';

/**
 * The auth API the app shell consumes (M11 app-shell part, TDS v2.0 §4.5).
 */
export interface AuthApi {
  /** True once a session (PKCE or development) is active. */
  authenticated: boolean;
  /** The active session, null while anonymous. */
  session: AuthSession | null;
  /** Display name of the signed-in user, null while anonymous. */
  displayName: string | null;
  /** Last login error, null when the flow is clean. */
  error: string | null;
  /** True when a Zitadel authority is configured (PKCE login available). */
  pkceConfigured: boolean;
  /** Starts the Zitadel authorization-code + PKCE login. */
  login: () => void;
  /** Signs the session out and clears the persisted session. */
  logout: () => void;
  /** Enters a development session with a hand-supplied token. */
  loginWithDevToken: (token: string) => void;
}

/**
 * Builds the AuthSession of a token set: the user identity (sub /
 * preferred_username) is decoded from the ID token, falling back to the
 * JWT access token's claims; no signature check happens in the browser
 * (the BFF validates every token server-side).
 */
export function toSession(tokens: TokenSet): AuthSession {
  const claims =
    (tokens.idToken !== null && decodeJwtClaims(tokens.idToken)) ||
    decodeJwtClaims(tokens.accessToken) ||
    null;
  return {
    token: tokens.accessToken,
    userId: typeof claims?.sub === 'string' ? claims.sub : null,
    userName:
      typeof claims?.preferred_username === 'string'
        ? claims.preferred_username
        : typeof claims?.name === 'string'
          ? claims.name
          : null,
  };
}

function parseJson<T>(raw: string | null): T | null {
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Creates the browser-side auth adapter: Zitadel PKCE endpoints plus
 * sessionStorage (PKCE pair) and localStorage (session). A null oidc
 * configuration keeps the adapter in development mode: only the
 * development-token path works.
 */
export function createBrowserAuthAdapter(oidc: OidcConfig | null): AuthAdapter {
  return {
    createAuthorizationRequest: (): Promise<AuthorizationRequest> => {
      if (oidc === null) {
        return Promise.reject(new Error('No OIDC authority configured'));
      }
      return createAuthorizationRequest(oidc);
    },
    savePkcePair: (state: string, codeVerifier: string) => {
      sessionStorage.setItem(PKCE_STORAGE_KEY, JSON.stringify({ state, codeVerifier }));
    },
    loadPkcePair: (): { state: string; codeVerifier: string } | null =>
      parseJson(sessionStorage.getItem(PKCE_STORAGE_KEY)),
    clearPkcePair: () => {
      sessionStorage.removeItem(PKCE_STORAGE_KEY);
    },
    exchangeCode: async (code: string, codeVerifier: string): Promise<AuthSession> => {
      if (oidc === null) {
        throw new Error('No OIDC authority configured');
      }
      return toSession(await exchangeCodeForTokens(oidc, code, codeVerifier));
    },
    saveSession: (session: AuthSession | null) => {
      if (session === null) {
        localStorage.removeItem(SESSION_STORAGE_KEY);
      } else {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      }
    },
    restoreSession: (): AuthSession | null =>
      parseJson<AuthSession>(localStorage.getItem(SESSION_STORAGE_KEY)),
  };
}

/** Props of the AuthProvider: the optional Zitadel OIDC configuration. */
export interface AuthProviderProps {
  oidc: OidcConfig | null;
  children: React.ReactNode;
}

const AuthContext = React.createContext<AuthApi | null>(null);

/**
 * Owns the login lifecycle for the SPA (M11 app-shell part, TDS v2.0
 * §4.5): boots from the OIDC redirect callback or the persisted session,
 * navigates to Zitadel once the machine holds an authorization URL, and
 * exposes the session plus login/logout actions through the auth context.
 */
export const AuthProvider: React.FC<AuthProviderProps> = ({ oidc, children }) => {
  const adapter = useMemo(() => createBrowserAuthAdapter(oidc), [oidc]);
  const machine = useMemo(() => createAuthMachine(adapter), [adapter]);
  const [state, send] = useMachine(machine);

  // Boot: consume the OIDC redirect callback (?code / ?error from Zitadel),
  // otherwise restore the persisted session. The callback query is always
  // stripped so a refresh does not replay the code.
  useEffect(() => {
    const callback = parseAuthorizationCallback(window.location.search);
    if (callback.code !== null && callback.state !== null) {
      const pair = adapter.loadPkcePair();
      if (pair === null || pair.state !== callback.state) {
        adapter.clearPkcePair();
        send({
          type: 'CALLBACK_ERROR',
          message:
            callback.errorDescription ??
            callback.error ??
            'Authorization callback state mismatch',
        });
      } else {
        send({ type: 'CODE_RECEIVED', code: callback.code, state: callback.state });
      }
      window.history.replaceState({}, '', window.location.pathname);
      return;
    }
    if (callback.error !== null) {
      window.history.replaceState({}, '', window.location.pathname);
      send({
        type: 'CALLBACK_ERROR',
        message: callback.errorDescription ?? callback.error,
      });
      return;
    }
    const session = adapter.restoreSession();
    if (session !== null) {
      send({ type: 'RESTORE', session });
    }
  }, [adapter, send]);

  // Navigate to Zitadel once the machine built the authorization URL.
  useEffect(() => {
    if (state.matches('redirecting') && state.context.authorizationUrl !== null) {
      window.location.assign(state.context.authorizationUrl);
    }
  }, [state]);

  const api = useMemo<AuthApi>(() => {
    const session = state.context.session;
    return {
      authenticated: state.matches('authenticated'),
      session,
      displayName: session !== null
        ? session.userName ?? session.userId ?? 'Signed in'
        : null,
      error: state.context.error,
      pkceConfigured: oidc !== null,
      login: () => send({ type: 'LOGIN' }),
      logout: () => send({ type: 'LOGOUT' }),
      loginWithDevToken: (token: string) => {
        const trimmed = token.trim();
        if (trimmed.length === 0) {
          return;
        }
        const claims = decodeJwtClaims(trimmed);
        send({
          type: 'LOGIN_DEV_TOKEN',
          session: {
            token: trimmed,
            userId: typeof claims?.sub === 'string' ? claims.sub : null,
            userName: typeof claims?.preferred_username === 'string'
              ? claims.preferred_username
              : typeof claims?.name === 'string' ? claims.name : null,
          },
        });
      },
    };
  }, [state, send, oidc]);

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
};

/**
 * Reads the auth API from the enclosing AuthProvider; throws when used
 * outside a provider so wiring mistakes surface immediately.
 */
export function useAuth(): AuthApi {
  const context = React.useContext(AuthContext);
  if (context === null) {
    throw new Error('useAuth requires an AuthProvider ancestor');
  }
  return context;
}
