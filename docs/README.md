
# Postmaster Implementation

This is a complete implementation of the Postmaster messaging system, a runtime extendable C# website using SignalR for real-time messaging. The implementation includes both backend and frontend components that can be integrated into your development environment.

## Architecture Overview

The Postmaster system consists of the following components:

1. **Core Interfaces**: Defines the contract for message handling, storage, and permissions
2. **DiskMessageStore**: Implements file-based message storage with routing capabilities
3. **MessageHub**: SignalR hub for real-time messaging with routing and authentication
4. **TypeScript Frontend**: Modern TypeScript implementation with XState for state management

## Backend Components

The backend is implemented in C# and includes:

- **IMessageStore**: Interface for message storage and retrieval operations
- **IMessageHandler**: Interface for handling messages and runtime extensibility
- **IPermissionHandler**: Interface for handling permissions and group membership
- **Message**: Class representing a message in the system
- **DiskMessageStore**: Implementation of IMessageStore using file system storage
- **PostgresMessageStore**: Implementation of IMessageStore using PostgreSQL (org standard, M10)
- **MessageHub**: SignalR hub for real-time messaging

## Frontend Components

The frontend is implemented in TypeScript with React and XState:

- **PostmasterClient**: React component for messaging UI
- **PostmasterService**: Non-React service for non-React applications
- **postmasterMachine**: XState machine for state management
- **types.ts**: TypeScript type definitions

## Integration Instructions

### Backend Integration

1. Update your project to .NET 7.0 or newer
2. Add the backend files to your project
3. Register the services in your Program.cs:

```csharp
// Add services to the container
builder.Services.AddSignalR();
builder.Services.AddSingleton<IMessageStore, DiskMessageStore.DiskMessageStore>(sp => 
    new DiskMessageStore.DiskMessageStore("/path/to/message/storage"));
builder.Services.AddSingleton<IMessageHandler, YourMessageHandlerImplementation>();
builder.Services.AddSingleton<IPermissionHandler, YourPermissionHandlerImplementation>();

// Configure SignalR
app.UseEndpoints(endpoints =>
{
    endpoints.MapHub<MessageHub>("/hub");
});
```

4. Implement the IMessageHandler and IPermissionHandler interfaces for your specific needs

### Frontend Integration

1. Install the required dependencies:

```bash
npm install @microsoft/signalr xstate @xstate/react react react-dom
```

2. Add the frontend files to your project
3. Use the PostmasterClient component in your application:

```tsx
import { PostmasterClient } from './PostmasterClient';

function App() {
  return (
    <div className="App">
      <PostmasterClient 
        config={{
          hubUrl: '/hub',
          tokenProvider: () => 'your-auth-token',
          onError: (error) => console.error('Error', error),
          onConnected: () => console.log('Connected'),
          onDisconnected: () => console.log('Disconnected'),
          onMessageReceived: (message) => console.log('Message received:', message)
        }}
      />
    </div>
  );
}
```

4. Or use the PostmasterService for non-React applications:

```ts
import { PostmasterService } from './PostmasterService';

const postmaster = new PostmasterService({
  hubUrl: '/hub',
  tokenProvider: () => 'your-auth-token',
  onError: (error) => console.error('Error', error),
  onConnected: () => console.log('Connected'),
  onDisconnected: () => console.log('Disconnected'),
  onMessageReceived: (message) => console.log('Message received:', message)
});

// Start the service
await postmaster.start();

// Send a message
await postmaster.sendToUser('user123', 'Hello, world!');
```

## Runtime Extensibility

The Postmaster system supports runtime extensibility through the IMessageHandler interface. You can register and unregister message processors at runtime:

```csharp
// Register a message processor
messageHandler.RegisterMessageProcessor("myService", async (message) => {
    // Process the message
    return new Message { 
        Content = "Response to " + message.Content,
        SenderId = "myService",
        SenderType = SenderType.Service,
        RecipientId = message.SenderId,
        RecipientType = RecipientType.User
    };
});

// Unregister a message processor
messageHandler.UnregisterMessageProcessor("myService");
```

## Message Routing

The system supports the following message routing patterns:

1. User to User
2. User to Service
3. User to Group
4. Service to User
5. Service to Group
6. Group to Members

Messages are stored in both the sender's outbound and the recipient's inbound folders, making it easy to track and retrieve messages.

## Authentication and Authorization

The MessageHub uses JWT authentication to secure the SignalR connection. You need to implement the IPermissionHandler interface to handle group membership and permissions.

## Folder Structure

The message store uses the following folder structure:

```
/service/{service name}/inbound/{date}/
/service/{service name}/outbound/{date}/
/group/{group name}/inbound/{date}/
/group/{group name}/outbound/{date}/
/user/{user name}/inbound/{date}/
/user/{user name}/outbound/{date}/
```

Each message is stored as a JSON file with the message ID as the filename.

## PostgreSQL Storage (M10)

`MessageStore:Provider=postgres` in the configuration switches the message store
from the disk folders to the org-standard PostgreSQL database (connection string
`DefaultConnection`, the same connection ERP.Host uses, rewritable by OpenBao at
runtime). Messages live in the `postmaster` schema, `messages` table: one row per
stored copy of a message (message id x owner type x owner id x direction), with
the full message JSON in the `payload` column and a query index on
owner/direction/timestamp. The schema is created at startup (EnsureCreated)
until migrations land.

## ErpLight BFF (M10)

Per TDS v2.0 §4.4, Postmaster.Api is ErpLight's gateway / backend-for-frontend.
The BFF surface is a YARP reverse proxy configured in the `ReverseProxy`
configuration section:

- **Reverse proxy**: `/api/{**catch-all}` forwards to ERP.Host plugin
  endpoints (`IEndpointContributor` surface). The cluster destination is
  `ReverseProxy:Clusters:erp-host:Destinations:host:Address` (development
  default `http://localhost:5100/`). The caller's `Authorization` header is
  forwarded untouched, so ERP.Host re-validates the token and enforces the
  per-plugin `Plugin-{module}` policies downstream.
- **Schema gateway**: `GET /schemas/{module}.json` is rewritten to ERP.Host's
  `GET /api/{module}/schema`, so the SPA can fetch the plugin-exposed draft
  2020-12 JSON Schemas without knowing the host topology.
- **Identity injection**: after authentication, the gateway strips any
  inbound `X-User-Id` / `X-User-Name` headers and injects the validated
  identity (`sub`, `preferred_username`) upstream, so identity headers are
  always gateway-controlled.
- **Authorization**: both route groups require an authenticated user
  (`RequireAuthenticatedUser` policy).

### Zitadel JWT validation

With `Jwt:Authority` set to the Zitadel instance URL, the bearer middleware
validates tokens via OIDC discovery + JWKS (RS256/ES256) with audience
`Jwt:Audience`; `preferred_username` is the name claim. Without
`Jwt:Authority`, the original development symmetric-key mode
(`Jwt:Key`/`Jwt:Issuer`/`Jwt:Audience`) is kept unchanged.

Deployment (Lars-side): Postmaster gets its own Zitadel application (JWT
access tokens) and OpenBao policy, and is deployed next to ERP.Host behind
the same ingress.

Note: the messaging permission layer (`JwtPermissionHandler`) still operates
on the development symmetric key; aligning it with Zitadel claims lands with
the SignalR realtime fan-out part of M10.

### Realtime fan-out (M10)

- **SignalR hub** (`/hub`, JWT bearer; browsers pass `access_token` in the
  query string): the hub user identifier is the token's `sub` claim (Zitadel
  subject; the inbound-mapped `nameid` and `Identity.Name` are fallbacks),
  matching the `X-User-Id` header the reverse proxy injects upstream.
- **Service fan-out endpoints** (authenticated, for ERP.Host-side services):
  `POST /rt/notify/user/{userId}` and `POST /rt/notify/group/{groupName}`
  persist the notification via service-to-user / service-to-group routing
  (offline users receive it on their next hub connect) and push it to the
  connected clients; `POST /rt/broadcast` pushes an ephemeral instance-wide
  broadcast; `GET /rt/health` reports the realtime status with the live
  hub connection count.
- **Client events**: `ReceiveMessage` (direct user notifications),
  `ReceiveGroupMessage` (group fan-out) and `ReceiveBroadcast` (instance-wide).
- **Permission layer** (`JwtPermissionHandler`): token validation now
  mirrors the bearer middleware - `Jwt:Authority` (Zitadel via OIDC
  discovery + JWKS, returning `sub` as the user identifier) or the
  development symmetric key (`Jwt:Key`), both read from configuration.

## Frontend Schema-Driven Forms (M11)

Per TDS v2.0 §4.5, the Postmaster React SPA renders its module data-entry
forms from the plugins' JSON Schemas fetched through the BFF schema gateway
(the same schemas that constrain the ERP database):

- **Schema gateway client** (`frontend/src/api/schemaGateway.ts`): fetches
  `GET /schemas/{module}.json` from the BFF with the current bearer token
  (`SchemaGatewayClient`; the token comes from a `TokenProvider` hook, the
  Zitadel PKCE login flow lands with the app-shell part of M11). Non-success
  responses raise `SchemaGatewayError` carrying the HTTP status.
- **Form rendering** (`frontend/src/schemaForm/SchemaForm.tsx`): the fetched
  schema is rendered by the json-subschema-form React adapter
  (`@json-subschema-form/core` + `@json-subschema-form/react`,
  DevelApp-ai/json-subschema-form), which validates the data in the browser
  against the schema as the user types; `SchemaForm` wraps `FormLogic` with a
  submit panel that reports the `SubmitResult`.
- **Load lifecycle** (`frontend/src/schemaForm/schemaFormMachine.ts`): an
  XState machine owns idle -LOAD-> loading -(schema)-> ready with a retryable
  loadError state, plus SUBMITTED/RESET transitions for the submit result.
- **Frontend CI** (`.github/workflows/frontend-ci.yml`): typecheck
  (`tsc --noEmit`), jest unit tests (ts-jest) and the webpack production
  build run on the three org-standard runners. The repo has no
  package-lock.json, so CI installs with `npm install`. The
  `@json-subschema-form/*` v0.1.0 packages are not on npmjs.org yet
  (trusted-publisher registration pending,
  DevelApp-ai/json-subschema-form#34), so the lane checks out the pinned
  `v0.1.0` tag of json-subschema-form, builds the core+react dists and
  installs them via `file:`; the `package.json` dependencies stay `^0.1.0`
  and resolve from npm once the packages are published.

## Frontend App Shell, PKCE Login and Realtime Feed (M11)

The app-shell part completes M11 (TDS v2.0 §4.5): the SPA gets its shell
(`frontend/src/appShell/`), the Zitadel login and the realtime feed.

- **PKCE login** (`frontend/src/auth/`): the OIDC authorization-code flow
  with PKCE (S256, RFC 7636) runs straight against the Zitadel OAuth v2
  endpoints of the configured authority. `pkce.ts` provides the code
  verifier/challenge and state generation (Web Crypto; the S256 mapping is
  pinned to the RFC 7636 appendix B vector in the unit tests), `oidc.ts`
  builds the authorization request, parses the redirect callback and
  exchanges the code at the token endpoint (`OidcError` carries the HTTP
  status), and decodes ID/access-token claims for the session identity - no
  signature check in the browser, the BFF validates every token
  server-side. `authMachine.ts` owns the lifecycle
  (anonymous -LOGIN-> creatingRequest -> redirecting ->, on boot,
  CODE_RECEIVED -> completing -> authenticated, with loginError states and
  retry), and `AuthProvider.tsx` binds it to the browser: the PKCE pair is
  persisted in sessionStorage across the redirect, the session in
  localStorage (`postmaster.auth.session`), and the redirect callback query
  is always stripped after consumption.
- **Development mode**: with no `oidc` block in the embedded configuration
  (`window.__POSTMASTER_CONFIG__` in `index.html`), the login panel offers a
  development-token path so the SPA runs against the local BFF without an
  identity provider.
- **App shell** (`frontend/src/appShell/AppShell.tsx`): header with the
  signed-in user and sign-out, module navigation over the seven ErpLight
  data modules (`modules.ts`: party, products, orders, inventory, finance,
  hr, projects) rendering the schema-driven module forms, plus the messaging
  view (`PostmasterClient`). The schema gateway client is created once; its
  token provider always reads the current session token.
- **Realtime feed** (`frontend/src/realtime/`): `realtimeMachine.ts` owns
  the hub connection lifecycle (disconnected -CONNECT-> live [connecting ->
  connected], retryable connectionLost, the invoked service owns and stops
  the connection), `signalrConnection.ts` builds the `/hub` connection with
  the access token and maps the M10 client events (`ReceiveMessage`,
  `ReceiveGroupMessage`, `ReceiveBroadcast`) onto feed notifications, and
  `RealtimeFeed.tsx` surfaces the connection status plus the newest
  notifications (capped at 50).
- **Unit tests**: jest suites cover the PKCE helpers (RFC vector), the OIDC
  request/exchange plumbing (fetch mocked), the auth machine (PKCE flow,
  state mismatch, dev login, logout), the realtime machine (connect,
  notifications, cap, loss/reconnect, disconnect) and the module registry.
