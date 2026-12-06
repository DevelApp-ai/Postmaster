import type { OidcConfig } from './auth/oidc';

/**
 * Runtime configuration of the Postmaster SPA (M11 app-shell part, TDS
 * v2.0 §4.5), embedded by the host page (index.html) through
 * window.__POSTMASTER_CONFIG__ so the production bundle stays build-time
 * independent of the deployment (the Zitadel authority and client id are
 * per-instance values).
 */

/** The embedded configuration shape. */
export interface PostmasterSpaConfig {
  /** The MessageHub URL of the Postmaster BFF (same-origin by default). */
  hubUrl: string;
  /** The Zitadel OIDC configuration; null in development mode. */
  oidc: OidcConfig | null;
}

/** The raw embedded shape from the host page. */
type EmbeddedConfig = {
  hubUrl?: string;
  oidc?: OidcConfig;
};

/**
 * Loads the SPA configuration from the host page; the OIDC block is only
 * honored when both authority and client id are present, otherwise the
 * app shell runs in development mode (development-token login).
 */
export function loadConfig(): PostmasterSpaConfig {
  const embedded =
    (globalThis as { __POSTMASTER_CONFIG__?: EmbeddedConfig }).__POSTMASTER_CONFIG__ ??
    {};
  const oidc =
    embedded.oidc !== undefined &&
    typeof embedded.oidc.authority === 'string' &&
    embedded.oidc.authority.length > 0 &&
    typeof embedded.oidc.clientId === 'string' &&
    embedded.oidc.clientId.length > 0
      ? embedded.oidc
      : null;
  return {
    hubUrl: typeof embedded.hubUrl === 'string' && embedded.hubUrl.length > 0
      ? embedded.hubUrl
      : '/hub',
    oidc,
  };
}
