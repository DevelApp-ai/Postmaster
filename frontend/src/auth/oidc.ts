import { computeCodeChallenge, generateCodeVerifier, generateState } from './pkce';

/**
 * OIDC plumbing for the SPA's Zitadel login (M11 app-shell part, TDS v2.0
 * §4.5): authorization-code flow with PKCE (S256), straight against the
 * Zitadel OAuth v2 endpoints of the configured authority. Tokens are never
 * validated in the browser; the BFF validates every token server-side.
 */

/** OIDC configuration for the SPA's Zitadel login. */
export interface OidcConfig {
  /** Zitadel instance URL (no trailing slash), e.g. https://id.example.org. */
  authority: string;
  /** The Zitadel project client id of the SPA (M3: postmaster-spa). */
  clientId: string;
  /** The redirect URI registered with the client; defaults to the current page. */
  redirectUri?: string;
  /** Extra scopes requested beyond "openid profile email". */
  scopes?: string[];
}

/** The token set returned by a successful code exchange. */
export interface TokenSet {
  accessToken: string;
  idToken: string | null;
  tokenType: string;
  expiresIn: number | null;
}

/**
 * Raised when the token endpoint answers with a non-success status or a
 * payload without an access token. Carries the HTTP status when known.
 */
export class OidcError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'OidcError';
    this.status = status;
  }
}

/** A freshly created PKCE authorization request. */
export interface AuthorizationRequest {
  authorizationUrl: string;
  state: string;
  codeVerifier: string;
}

/** The parsed authorization redirect callback (OIDC core §3.1.2.6). */
export interface AuthorizationCallback {
  code: string | null;
  error: string | null;
  errorDescription: string | null;
  state: string | null;
}

const DEFAULT_SCOPES = ['openid', 'profile', 'email'];

function normalizeAuthority(config: OidcConfig): string {
  return config.authority.replace(/\/+$/, '');
}

/** The Zitadel authorization endpoint of the configured authority. */
export function authorizationEndpoint(config: OidcConfig): string {
  return `${normalizeAuthority(config)}/oauth/v2/authorize`;
}

/** The Zitadel token endpoint of the configured authority. */
export function tokenEndpoint(config: OidcConfig): string {
  return `${normalizeAuthority(config)}/oauth/v2/token`;
}

/**
 * The redirect URI of the request: the configured one, or the current page
 * (origin + pathname, query stripped) when the SPA is served from the
 * redirect location registered in Zitadel.
 */
export function redirectUriOrDefault(config: OidcConfig): string {
  if (config.redirectUri) {
    return config.redirectUri;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${window.location.pathname}`;
  }
  return '';
}

/**
 * Creates a complete authorization-code + PKCE (S256) request for the
 * configured Zitadel client: the authorize URL plus the state and
 * code_verifier values the caller must persist across the redirect.
 */
export async function createAuthorizationRequest(
  config: OidcConfig,
): Promise<AuthorizationRequest> {
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await computeCodeChallenge(codeVerifier);
  const state = generateState();
  const scope = [...DEFAULT_SCOPES, ...(config.scopes ?? [])].join(' ');

  const url = new URL(authorizationEndpoint(config));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUriOrDefault(config));
  url.searchParams.set('scope', scope);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);

  return { authorizationUrl: url.toString(), state, codeVerifier };
}

/**
 * Parses the query string of the redirect callback URL into its OIDC
 * parameters; absent parameters come back as null.
 */
export function parseAuthorizationCallback(search: string): AuthorizationCallback {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return {
    code: params.get('code'),
    error: params.get('error'),
    errorDescription: params.get('error_description'),
    state: params.get('state'),
  };
}

/**
 * Exchanges the authorization code for tokens at the Zitadel token endpoint
 * (grant_type=authorization_code with the PKCE code_verifier, RFC 7636
 * §4.5.3). Non-success responses raise OidcError carrying the status.
 */
export async function exchangeCodeForTokens(
  config: OidcConfig,
  code: string,
  codeVerifier: string,
): Promise<TokenSet> {
  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('code', code);
  body.set('redirect_uri', redirectUriOrDefault(config));
  body.set('client_id', config.clientId);
  body.set('code_verifier', codeVerifier);

  const response = await fetch(tokenEndpoint(config), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new OidcError(`Token endpoint returned ${response.status}`, response.status);
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const accessToken = payload.access_token;
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new OidcError('Token endpoint response has no access_token', response.status);
  }

  return {
    accessToken,
    idToken: typeof payload.id_token === 'string' ? payload.id_token : null,
    tokenType: typeof payload.token_type === 'string' ? payload.token_type : 'Bearer',
    expiresIn: typeof payload.expires_in === 'number' ? payload.expires_in : null,
  };
}

/**
 * Decodes the payload claims of a JWT (the ID token, or a JWT access token)
 * without verifying any signature: the browser never validates tokens, the
 * BFF does on every call. Returns null for non-JWT inputs.
 */
export function decodeJwtClaims(jwt: string): Record<string, unknown> | null {
  const segments = jwt.split('.');
  if (segments.length < 2) {
    return null;
  }
  try {
    const base64 = segments[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    const claims = JSON.parse(json);
    if (claims && typeof claims === 'object') {
      return claims as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
