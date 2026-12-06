import {
  CODE_VERIFIER_LENGTH,
  CODE_VERIFIER_MAX_LENGTH,
  CODE_VERIFIER_MIN_LENGTH,
  base64UrlEncode,
  computeCodeChallenge,
  generateCodeVerifier,
  generateState,
  randomString,
} from './pkce';

/**
 * Unit tests for the PKCE helpers (M11 app-shell part, TDS v2.0 §4.5). The
 * S256 mapping is pinned against the RFC 7636 appendix B test vector.
 */

describe('base64UrlEncode', () => {
  it('encodes bytes as unpadded base64url', () => {
    // RFC 7636 appendix B: SHA-256 of the test verifier.
    const sha256Bytes = new Uint8Array([
      0x19, 0x1f, 0xa9, 0x29, 0x86, 0xd2, 0x0f, 0x1f, 0x73, 0xf5, 0x3c, 0x2f, 0x3c,
      0x4c, 0x39, 0x9e, 0x0c, 0x67, 0xd4, 0x5a, 0xa1, 0x0a, 0x63, 0xf7, 0x9e, 0x0c,
      0x57, 0xd8, 0xb2, 0xc6, 0xf1, 0xfd,
    ]);
    expect(base64UrlEncode(sha256Bytes)).toBe(
      'GR-pKYbSDx9z9TwvPEw5ngxn1FqhCmP3ngxX2LLG8f0',
    );
  });

  it('produces no padding characters', () => {
    expect(base64UrlEncode(new Uint8Array([1]))).not.toMatch(/=|\+|\//);
    expect(base64UrlEncode(new Uint8Array([1, 2]))).not.toMatch(/=|\+|\//);
    expect(base64UrlEncode(new Uint8Array([1, 2, 3]))).not.toMatch(/=|\+|\//);
  });
});

describe('computeCodeChallenge', () => {
  it('matches the RFC 7636 appendix B test vector (S256)', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    await expect(computeCodeChallenge(verifier)).resolves.toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('generateCodeVerifier', () => {
  it('stays inside the RFC 7636 length bounds', () => {
    for (let i = 0; i < 10; i++) {
      const verifier = generateCodeVerifier();
      expect(verifier.length).toBeGreaterThanOrEqual(CODE_VERIFIER_MIN_LENGTH);
      expect(verifier.length).toBeLessThanOrEqual(CODE_VERIFIER_MAX_LENGTH);
      expect(verifier.length).toBe(CODE_VERIFIER_LENGTH);
      expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/);
    }
  });
});

describe('generateState', () => {
  it('generates unreserved-charset values that differ between calls', () => {
    const first = generateState();
    const second = generateState();
    expect(first).toMatch(/^[A-Za-z0-9\-._~]+$/);
    expect(second).toMatch(/^[A-Za-z0-9\-._~]+$/);
    expect(first).not.toBe(second);
  });
});

describe('randomString', () => {
  it('returns the requested length over the unreserved charset', () => {
    const value = randomString(64);
    expect(value).toHaveLength(64);
    expect(value).toMatch(/^[A-Za-z0-9\-._~]+$/);
  });

  it('rejects non-positive lengths', () => {
    expect(() => randomString(0)).toThrow();
    expect(() => randomString(-1)).toThrow();
  });
});
