import React, { useState } from 'react';

/**
 * Props of the login panel: whether the Zitadel PKCE login is available,
 * the login actions, and the last login error.
 */
export interface LoginPanelProps {
  pkceConfigured: boolean;
  onLogin: () => void;
  onDevLogin: (token: string) => void;
  error: string | null;
}

/**
 * Login panel of the app shell (M11 app-shell part, TDS v2.0 §4.5): with a
 * Zitadel authority configured it offers the PKCE login (authorization-code
 * flow, S256); the development-token path stays available so the SPA runs
 * against the local BFF without an identity provider.
 */
export const LoginPanel: React.FC<LoginPanelProps> = ({
  pkceConfigured,
  onLogin,
  onDevLogin,
  error,
}) => {
  const [devToken, setDevToken] = useState('');

  return (
    <section className="login-panel" aria-label="Sign in">
      <h1>Postmaster — ErpLight</h1>
      <p>Sign in to reach the ErpLight module forms and the messaging surface.</p>
      {error !== null && (
        <p className="login-error" role="alert">
          {error}
        </p>
      )}
      {pkceConfigured && (
        <button type="button" className="login-button" onClick={onLogin}>
          Sign in with Zitadel
        </button>
      )}
      <div className="dev-login">
        <label htmlFor="dev-token">
          Development token (local BFF without Zitadel)
        </label>
        <input
          id="dev-token"
          type="password"
          placeholder="Paste a development JWT"
          value={devToken}
          onChange={(event) => setDevToken(event.target.value)}
        />
        <button
          type="button"
          className="login-button login-button-secondary"
          disabled={devToken.trim().length === 0}
          onClick={() => {
            onDevLogin(devToken);
          }}
        >
          Use development token
        </button>
      </div>
    </section>
  );
};
