import type { JsonSchema } from '@json-subschema-form/core';

/**
 * Provides the bearer access token for BFF calls (M10 gateway routes require
 * an authenticated user). The SPA login flow (Zitadel PKCE) lands with the
 * M11 app-shell part; for now the token is whatever the host environment
 * supplies (localStorage in the dev scaffold).
 */
export type TokenProvider = () => string | Promise<string>;

/**
 * Raised when the schema gateway answers with a non-success status. Carries
 * the HTTP status so callers can distinguish "unauthenticated" (401) from
 * "unknown module" (404) without parsing the message.
 */
export class SchemaGatewayError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SchemaGatewayError';
    this.status = status;
  }
}

/**
 * Client for the Postmaster BFF schema gateway (M10, TDS v2.0 §4.4):
 * GET {base}/schemas/{module}.json returns the plugin-exposed JSON Schema
 * that drives the SPA's data-entry forms (M11, TDS v2.0 §4.5).
 */
export class SchemaGatewayClient {
  private readonly baseUrl: string;
  private readonly tokenProvider: TokenProvider;

  constructor(baseUrl: string, tokenProvider: TokenProvider) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.tokenProvider = tokenProvider;
  }

  /**
   * Fetches the JSON Schema for a module.
   */
  public async getModuleSchema(moduleId: string): Promise<JsonSchema> {
    const token = await this.tokenProvider();
    const url = `${this.baseUrl}/schemas/${encodeURIComponent(moduleId)}.json`;
    const response = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });

    if (!response.ok) {
      throw new SchemaGatewayError(
        `Schema gateway returned ${response.status} for module "${moduleId}"`,
        response.status,
      );
    }

    return (await response.json()) as JsonSchema;
  }
}
