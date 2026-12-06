import {
  OidcError,
  authorizationEndpoint,
  createAuthorizationRequest,
  decodeJwtClaims,
  exchangeCodeForTokens,
  parseAuthorizationCallback,
  tokenEndpoint,
} from './oidc';
import { computeCodeChallenge } from './pkce';

/**
 * Unit tests for the OIDC plumbing of the Zitadel PKCE login (M11
 * app-shell part, TDS v2.0 §4.5). The fetch API is mocked on globalThis;
 * the tested unit is DOM-free.
 */

const config = {
  authority: 'https://id.example.org',
  clientId: 'postmaster-spa',
  redirectUri: 'https://app.example.org/',
  scopes: ['urn:zitadel:iam:org:project:id:zitadel:aud'],
};

describe('endpoints', () => {
  it('derives the Zitadel OAuth v2 endpoints from the authority', () => {
    expect(authorizationEndpoint(config)).toBe('https://id.example.org/oauth/v2/authorize');
    expect(tokenEndpoint(config)).toBe('https://id.example.org/oauth/v2/token');
  });

  it('normalizes trailing slashes in the authority', () => {
    expect(authorizationEndpoint({ ...config, authority: 'https://id.example.org/' })).toBe(
      'https://id.example.org/oauth/v2/authorize',
    );
  });
});

describe('createAuthorizationRequest', () => {
  it('builds an authorization-code + PKCE S256 request', async () => {
    // Act
    const request = await createAuthorizationRequest(config);

    // Assert
    const url = new URL(request.authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://id.example.org/oauth/v2/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('postmaster-spa');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.org/');
    expect(url.searchParams.get('scope')).toContain('openid');
    expect(url.searchParams.get('scope')).toContain(
      'urn:zitadel:iam:org:project:id:zitadel:aud',
    );
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(request.state);

    // The challenge is the S256 of the returned verifier (consistency).
    await expect(computeCodeChallenge(request.codeVerifier)).resolves.toBe(
      url.searchParams.get('code_challenge'),
    );
  });
});

describe('parseAuthorizationCallback', () => {
  it('reads the code and state of a successful redirect', () => {
    const callback = parseAuthorizationCallback('?code=abc&state=xyz');
    expect(callback.code).toBe('abc');
    expect(callback.state).toBe('xyz');
    expect(callback.error).toBeNull();
    expect(callback.errorDescription).toBeNull();
  });

  it('reads the error parameters of a failed redirect', () => {
    const callback = parseAuthorizationCallback('?error=access_denied&error_description=user+rejected');
    expect(callback.code).toBeNull();
    expect(callback.error).toBe('access_denied');
    expect(callback.errorDescription).toBe('user rejected');
  });

  it('accepts a query string without the leading question mark', () => {
    expect(parseAuthorizationCallback('code=abc').code).toBe('abc');
  });
});

describe('exchangeCodeForTokens', () => {
  function mockFetch(status: number, body: unknown): {
    calls: Array<{ url: unknown; init: RequestInit | undefined }>;
  } {
    const calls: Array<{ url: unknown; init: RequestInit | undefined }> = [];
    (globalThis as Record<string, unknown>).fetch = (url: unknown, init?: unknown) => {
      calls.push({ url, init: init as RequestInit });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    };
    return { calls };
  }

  it('posts the authorization_code grant with the PKCE verifier', async () => {
    // Arrange
    const { calls } = mockFetch(200, {
      access_token: 'at-1',
      id_token: 'it-1',
      token_type: 'Bearer',
      expires_in: 3600,
    });

    // Act
    const tokens = await exchangeCodeForTokens(config, 'code-1', 'verifier-1');

    // Assert
    expect(tokens).toEqual({
      accessToken: 'at-1',
      idToken: 'it-1',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://id.example.org/oauth/v2/token');
    expect((calls[0].init as RequestInit).method).toBe('POST');
    expect(new Headers((calls[0].init as RequestInit).headers).get('Content-Type')).toBe(
      'application/x-www-form-urlencoded',
    );
    const body = new URLSearchParams(String((calls[0].init as RequestInit).body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('code-1');
    expect(body.get('client_id')).toBe('postmaster-spa');
    expect(body.get('redirect_uri')).toBe('https://app.example.org/');
    expect(body.get('code_verifier')).toBe('verifier-1');
  });

  it('throws OidcError with the status on a non-success response', async () => {
    mockFetch(400, { error: 'invalid_grant' });
    await expect(exchangeCodeForTokens(config, 'stale', 'verifier')).rejects.toBeInstanceOf(
      OidcError,
    );
    await expect(exchangeCodeForTokens(config, 'stale', 'verifier')).rejects.toMatchObject({
      status: 400,
    });
  });

  it('throws OidcError when the response has no access_token', async () => {
    mockFetch(200, { token_type: 'Bearer' });
    await expect(exchangeCodeForTokens(config, 'code-1', 'verifier')).rejects.toMatchObject({
      name: 'OidcError',
      message: expect.stringContaining('access_token'),
    });
  });
});

describe('decodeJwtClaims', () => {
  function base64Url(value: string): string {
    return Buffer.from(value, 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  it('decodes the payload claims of a JWT', () => {
    const claims = { sub: 'user-1', preferred_username: 'lars' };
    const jwt = `${base64Url('{"alg":"RS256"}')}.${base64Url(JSON.stringify(claims))}.sig`;
    expect(decodeJwtClaims(jwt)).toEqual(claims);
  });

  it('decodes UTF-8 claim values', () => {
    const claims = { name: 'Lars Børgesen', sub: 'user-2' };
    const jwt = `${base64Url('{"alg":"RS256"}')}.${base64Url(JSON.stringify(claims))}.sig`;
    expect(decodeJwtClaims(jwt)).toEqual(claims);
  });

  it('returns null for non-JWT inputs', () => {
    expect(decodeJwtClaims('not-a-jwt')).toBeNull();
    expect(decodeJwtClaims('a.b.c')).toBeNull();
  });
});
