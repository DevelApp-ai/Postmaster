import { HubConnection, HubConnectionBuilder, LogLevel } from '@microsoft/signalr';
import {
  RealtimeConnectionFactory,
  RealtimeNotification,
  RealtimeNotificationKind,
} from './realtimeMachine';

/**
 * SignalR wiring of the realtime machine to the Postmaster MessageHub (M11
 * app-shell part, TDS v2.0 §4.4/§4.5): the factory builds a hub connection
 * to the configured hub URL with the Zitadel access token and maps the M10
 * client events onto feed notifications.
 */

/** The hub message payload shape (camelCase JSON of the backend Message). */
interface HubMessage {
  id?: string | null;
  content?: string | null;
  senderId?: string | null;
  senderType?: number | null;
  timestamp?: string | null;
}

/** Counter for fallback notification ids of hub messages without one. */
let unnamedNotificationCounter = 0;

/**
 * Maps a hub message payload to a feed notification; kind and group come
 * from the event the message arrived on (ReceiveMessage = direct user
 * notification, ReceiveGroupMessage = group fan-out, ReceiveBroadcast =
 * instance-wide broadcast).
 */
export function toNotification(
  kind: RealtimeNotificationKind,
  message: HubMessage,
  group?: string,
): RealtimeNotification {
  unnamedNotificationCounter += 1;
  return {
    id:
      typeof message?.id === 'string' && message.id.length > 0
        ? message.id
        : `rt-${Date.now()}-${unnamedNotificationCounter}`,
    kind,
    group: typeof group === 'string' ? group : null,
    senderId: typeof message?.senderId === 'string' ? message.senderId : null,
    content: typeof message?.content === 'string' ? message.content : '',
    receivedAt: new Date().toISOString(),
  };
}

/**
 * Creates the SignalR connection factory for the realtime machine: the
 * built connection carries the access token through accessTokenFactory
 * (re-read per (re)connect, so a fresh token is used after re-login) and
 * wires the three M10 client events.
 */
export function createSignalRConnectionFactory(hubUrl: string): RealtimeConnectionFactory {
  return (token: string, onNotification, onClosed) => {
    const connection: HubConnection = new HubConnectionBuilder()
      .withUrl(hubUrl, { accessTokenFactory: () => token })
      .withAutomaticReconnect()
      .configureLogging(LogLevel.Warning)
      .build();

    connection.on('ReceiveMessage', (message: HubMessage) =>
      onNotification(toNotification('user', message)),
    );
    connection.on('ReceiveGroupMessage', (groupName: string, message: HubMessage) =>
      onNotification(toNotification('group', message, groupName)),
    );
    connection.on('ReceiveBroadcast', (message: HubMessage) =>
      onNotification(toNotification('broadcast', message)),
    );
    connection.onclose((error?: Error | undefined) =>
      onClosed(typeof error?.message === 'string' ? error.message : null),
    );

    return {
      start: () => connection.start(),
      stop: () => connection.stop(),
    };
  };
}
