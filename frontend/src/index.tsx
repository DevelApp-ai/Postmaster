import React from 'react';
import ReactDOM from 'react-dom/client';
import { PostmasterClient } from '../PostmasterClient';
import { SchemaFormModule } from './schemaForm/SchemaFormModule';
import { SchemaGatewayClient } from './api/schemaGateway';
import './css/main.css';

// Schema gateway client (M11, TDS v2.0 §4.5). Created once at module scope so
// it keeps a stable identity: the schema-form machine re-loads a module's
// form whenever the gateway instance or module id changes. Same-origin calls
// hit the Postmaster BFF (/schemas/{module}.json); in webpack dev mode the
// dev-server proxies /schemas to the API, like the existing /hub proxy.
const schemaGateway = new SchemaGatewayClient('', () => localStorage.getItem('auth_token') || '');

// Example of how to use the PostmasterClient component
const App = () => {
  return (
    <div className="app-container">
      <header>
        <h1>Postmaster Messaging</h1>
      </header>
      
      <main>
        <PostmasterClient 
          config={{
            hubUrl: '/hub',
            tokenProvider: () => localStorage.getItem('auth_token') || '',
            onError: (error) => console.error('Postmaster error:', error),
            onConnected: () => console.log('Connected to Postmaster hub'),
            onDisconnected: () => console.log('Disconnected from Postmaster hub'),
            onMessageReceived: (message) => console.log('New message received:', message)
          }}
        />
        <SchemaFormModule gateway={schemaGateway} moduleId="products" />
      </main>
      
      <footer>
        <p>Powered by Postmaster - Runtime Extendable Messaging</p>
      </footer>
    </div>
  );
};

// Render the app
const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
