import React, { useMemo, useRef, useState } from 'react';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { SchemaGatewayClient } from '../api/schemaGateway';
import { SchemaFormModule } from '../schemaForm/SchemaFormModule';
import { PostmasterClient } from '../../PostmasterClient';
import { RealtimeFeed } from '../realtime/RealtimeFeed';
import { LoginPanel } from './LoginPanel';
import { MESSAGING_VIEW, MODULES, isMessagingView, moduleOfView } from './modules';
import type { OidcConfig } from '../auth/oidc';

/**
 * Props of the app shell: the optional Zitadel OIDC configuration (PKCE
 * login) and the MessageHub URL of the realtime surface.
 */
export interface AppShellProps {
  oidc: OidcConfig | null;
  hubUrl: string;
}

/**
 * The ErpLight app shell (M11, TDS v2.0 §4.5): wraps the SPA in the auth
 * provider and renders the shell body once a session is active.
 */
export const AppShell: React.FC<AppShellProps> = ({ oidc, hubUrl }) => (
  <AuthProvider oidc={oidc}>
    <AppShellBody hubUrl={hubUrl} />
  </AuthProvider>
);

/**
 * The authenticated shell (M11 app-shell part, TDS v2.0 §4.5): header with
 * the user and sign-out, module navigation over the seven ErpLight data
 * modules (schema-driven forms via the BFF schema gateway) plus the
 * messaging view, and the realtime feed wired to the M10 fan-out surface.
 */
const AppShellBody: React.FC<{ hubUrl: string }> = ({ hubUrl }) => {
  const auth = useAuth();
  const [view, setView] = useState<string>(MODULES[0].id);

  // The gateway is created once; its token provider always reads the
  // current token, so a re-login keeps the same gateway identity (the
  // schema-form machine only reloads when the gateway or module changes).
  const tokenRef = useRef('');
  tokenRef.current = auth.session !== null ? auth.session.token : '';
  const gateway = useMemo(
    () => new SchemaGatewayClient('', () => tokenRef.current),
    [],
  );

  if (!auth.authenticated || auth.session === null) {
    return (
      <div className="app-container">
        <LoginPanel
          pkceConfigured={auth.pkceConfigured}
          onLogin={auth.login}
          onDevLogin={auth.loginWithDevToken}
          error={auth.error}
        />
      </div>
    );
  }

  const token = auth.session.token;
  const activeModule = moduleOfView(view);

  return (
    <div className="app-shell">
      <header className="app-shell-header">
        <h1>Postmaster — ErpLight</h1>
        <div className="app-shell-user">
          <span>{auth.displayName}</span>
          <button type="button" className="logout-button" onClick={auth.logout}>
            Sign out
          </button>
        </div>
      </header>

      <div className="app-shell-body">
        <nav className="app-shell-nav" aria-label="Modules">
          {MODULES.map((module) => (
            <button
              key={module.id}
              type="button"
              className={
                !isMessagingView(view) && view === module.id
                  ? 'nav-item nav-item-active'
                  : 'nav-item'
              }
              onClick={() => setView(module.id)}
            >
              {module.label}
            </button>
          ))}
          <button
            type="button"
            className={
              isMessagingView(view) ? 'nav-item nav-item-active' : 'nav-item'
            }
            onClick={() => setView(MESSAGING_VIEW)}
          >
            Messaging
          </button>
        </nav>

        <main className="app-shell-main">
          {isMessagingView(view) ? (
            <PostmasterClient
              config={{
                hubUrl,
                tokenProvider: () => token,
                onError: (error) => console.error('Postmaster error:', error),
                onConnected: () => console.log('Connected to Postmaster hub'),
                onDisconnected: () => console.log('Disconnected from Postmaster hub'),
                onMessageReceived: (message) =>
                  console.log('New message received:', message),
              }}
            />
          ) : activeModule !== null ? (
            <SchemaFormModule gateway={gateway} moduleId={activeModule.id} />
          ) : null}
        </main>

        <RealtimeFeed hubUrl={hubUrl} token={token} />
      </div>

      <footer>
        <p>Powered by Postmaster — Runtime Extendable Messaging</p>
      </footer>
    </div>
  );
};
