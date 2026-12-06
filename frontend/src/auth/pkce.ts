/**
 * PKCE (RFC 7636) helpers for the SPA's Zitadel OIDC login (M11 app-shell
 * part, TDS v2.0 §4.5). All randomness and hashing goes through the Web
 * Crypto API, available in browsers and in the Node >= 20 CI runners, so
 * the module stays dependency-free and unit-testable.
 */

/** Minimum code_verifier length (RFC 7636 §4.1). */
export const CODE_VERIFIER_MIN_LENGTH = 43;

/** Maximum code_verifier length (RFC 7636 §4.1). */
export const CODE_VERIFIER_MAX_LENGTH = 128;

/** Length of generated code_verifiers (comfortably inside the RFC range). */
export const CODE_VERIFIER_LENGTH = 64;

/** Length of generated anti-CSRF state values. */
export const STATE_LENGTH = 32;

/** The unreserved characters RFC 7636 §4.1 allows in a code_verifier. */
const CODE_VERIFIER_CHARSET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

function getCrypto(): Crypto {
  const cryptoApi = (globalThis as { crypto?: Crypto }).crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('Web Crypto API is unavailable; PKCE requires crypto.getRandomValues');
  }
  return cryptoApi;
}

/**
 * Encodes bytes as unpadded base64url (RFC 4648 §5), the encoding RFC 7636
 * uses for the S256 code_challenge.
 */
export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generates a cryptographically random string over the RFC 7636 unreserved
 * charset.
 */
export function randomString(length: number): string {
  if (length <= 0) {
    throw new Error('length must be positive');
  }
  const values = new Uint32Array(length);
  getCrypto().getRandomValues(values);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += CODE_VERIFIER_CHARSET[values[i] % CODE_VERIFIER_CHARSET.length];
  }
  return result;
}

/**
 * Generates a PKCE code_verifier (RFC 7636 §4.1): 43-128 characters from the
 * unreserved set.
 */
export function generateCodeVerifier(): string {
  return randomString(CODE_VERIFIER_LENGTH);
}

/**
 * Computes the S256 code_challenge of a code_verifier (RFC 7636 §4.2):
 * BASE64URL(SHA256(ASCII(code_verifier))).
 */
export async function computeCodeChallenge(codeVerifier: string): Promise<string> {
  const digest = await getCrypto().subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  );
  return base64UrlEncode(new Uint8Array(digest));
}

/**
 * Generates the anti-CSRF state value of an authorization request; the value
 * is verified against the redirect callback before the code is exchanged.
 */
export function generateState(): string {
  return randomString(STATE_LENGTH);
}
