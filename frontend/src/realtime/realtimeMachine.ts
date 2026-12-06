import { createMachine, assign } from 'xstate';

/**
 * Realtime feed wiring of the SPA to the M10 fan-out surface (M11
 * app-shell part, TDS v2.0 §4.4/§4.5): the machine owns the hub connection
 * lifecycle and the notification feed fed by the MessageHub client
 * events (ReceiveMessage / ReceiveGroupMessage / ReceiveBroadcast).
 */

/** Kind of a realtime notification, by originating M10 surface. */
export type RealtimeNotificationKind = 'user' | 'group' | 'broadcast';

/** A realtime notification shown in the app-shell feed. */
export interface RealtimeNotification {
  id: string;
  kind: RealtimeNotificationKind;
  group: string | null;
  senderId: string | null;
  content: string;
  receivedAt: string;
}

/** Maximum notifications kept in the feed; the oldest are dropped. */
export const NOTIFICATION_LIMIT = 50;

/**
 * A live realtime connection (the SignalR hub connection in the app, a
 * fake in unit tests). The machine stops it through the service cleanup.
 */
export interface RealtimeConnection {
  start(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Creates a realtime connection for a token; hub events flow back through
 * the callbacks. onClosed fires when the connection dropped (stop() is
 * owned by the machine, never reported back).
 */
export type RealtimeConnectionFactory = (
  token: string,
  onNotification: (notification: RealtimeNotification) => void,
  onClosed: (error: string | null) => void,
) => RealtimeConnection;

/** Context of the realtime machine. */
export interface RealtimeContext {
  token: string | null;
  notifications: RealtimeNotification[];
  error: string | null;
}

/** Events driving the realtime machine. */
export type RealtimeEvent =
  | { type: 'CONNECT'; token: string }
  | { type: 'DISCONNECT' }
  | { type: 'CONNECTED' }
  | { type: 'CONNECTION_FAILED'; error: string }
  | { type: 'NOTIFICATION'; notification: RealtimeNotification }
  | { type: 'CONNECTION_CLOSED'; error: string | null };

/**
 * Creates the XState machine owning the realtime connection lifecycle
 * (M11 app-shell part): disconnected -CONNECT-> live (connecting ->
 * connected), with a retryable connectionLost state when the hub drops
 * or rejects the connection. The invoked service owns the connection;
 * leaving the live state stops it through the service cleanup.
 */
export function createRealtimeMachine(connect: RealtimeConnectionFactory) {
  return createMachine<RealtimeContext, RealtimeEvent>(
    {
      id: 'realtime',
      initial: 'disconnected',
      context: {
        token: null,
        notifications: [],
        error: null,
      },
      states: {
        disconnected: {
          on: {
            CONNECT: {
              target: 'live',
              actions: assign({
                token: (_, event) => event.token,
                notifications: (_, __) => [],
                error: (_, __) => null,
              }),
            },
          },
        },
        // The invoked service owns the hub connection for the whole live
        // lifetime (connecting + connected); exiting this state stops it.
        live: {
          initial: 'connecting',
          on: {
            DISCONNECT: {
              target: 'disconnected',
              actions: assign({ token: (_, __) => null }),
            },
            CONNECTION_CLOSED: {
              target: 'connectionLost',
              actions: assign({
                error: (_, event) => event.error ?? 'Connection closed',
              }),
            },
          },
          invoke: {
            src: (context, event) => (callback) => {
              if (event.type !== 'CONNECT' || context.token === null) {
                callback({ type: 'CONNECTION_FAILED', error: 'No token' });
                return;
              }
              const connection = connect(
                context.token,
                (notification) => callback({ type: 'NOTIFICATION', notification }),
                (error) => callback({ type: 'CONNECTION_CLOSED', error }),
              );
              connection
                .start()
                .then(() => callback({ type: 'CONNECTED' }))
                .catch((startError: unknown) =>
                  callback({
                    type: 'CONNECTION_FAILED',
                    error: String((startError as Error)?.message ?? startError),
                  }),
                );
              // Service cleanup: leaving the live state stops the hub.
              return () => {
                void connection.stop();
              };
            },
          },
          states: {
            connecting: {
              on: {
                CONNECTED: 'connected',
                // Absolute id: connectionLost is a root-level sibling of
                // live, not a child of live, so a relative target would
                // resolve against live and not find it.
                CONNECTION_FAILED: {
                  target: '#realtime.connectionLost',
                  actions: assign({ error: (_, event) => event.error }),
                },
              },
            },
            connected: {
              on: {
                NOTIFICATION: { actions: 'appendNotification' },
              },
            },
          },
        },
        connectionLost: {
          on: {
            CONNECT: {
              target: 'live',
              actions: assign({
                token: (_, event) => event.token,
                error: (_, __) => null,
              }),
            },
            DISCONNECT: 'disconnected',
          },
        },
      },
    },
    {
      actions: {
        appendNotification: assign({
          notifications: (context, event) => {
            if (event.type !== 'NOTIFICATION') {
              return context.notifications;
            }
            return [...context.notifications, event.notification].slice(
              -NOTIFICATION_LIMIT,
            );
          },
        }),
      },
    },
  );
}
