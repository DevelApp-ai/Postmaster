import React from 'react';
import ReactDOM from 'react-dom/client';
import { AppShell } from './appShell/AppShell';
import { loadConfig } from './config';
import './css/main.css';

// SPA runtime configuration (M11 app-shell part, TDS v2.0 §4.5): the
// embedded config carries the MessageHub URL and, when the instance runs
// against Zitadel, the OIDC authority/client of the postmaster-spa client
// for the PKCE login; without it the app shell runs in development mode.
const config = loadConfig();

// Render the ErpLight app shell: PKCE login, module navigation with
// schema-driven forms over the BFF schema gateway, messaging and the
// realtime feed.
const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
root.render(
  <React.StrictMode>
    <AppShell oidc={config.oidc} hubUrl={config.hubUrl} />
  </React.StrictMode>
);
