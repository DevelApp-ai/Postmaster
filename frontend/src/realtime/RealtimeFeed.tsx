import React, { useEffect, useMemo } from 'react';
import { useMachine } from '@xstate/react';
import { createRealtimeMachine } from './realtimeMachine';
import { createSignalRConnectionFactory } from './signalrConnection';

/**
 * Props of the realtime feed: the MessageHub URL and the Zitadel access
 * token; the feed connects while a token is present.
 */
export interface RealtimeFeedProps {
  hubUrl: string;
  token: string | null;
}

/**
 * Realtime feed of the app shell (M11 app-shell part, TDS v2.0 §4.4/§4.5):
 * connects to the Postmaster MessageHub with the session token, surfaces
 * the connection status and lists the notifications the M10 fan-out
 * surface pushes (direct, group and broadcast events), newest last.
 */
export const RealtimeFeed: React.FC<RealtimeFeedProps> = ({ hubUrl, token }) => {
  const factory = useMemo(() => createSignalRConnectionFactory(hubUrl), [hubUrl]);
  const machine = useMemo(() => createRealtimeMachine(factory), [factory]);
  const [state, send] = useMachine(machine);

  // Connect while a token is present; disconnect when it goes away.
  useEffect(() => {
    if (token !== null && token.length > 0) {
      send({ type: 'CONNECT', token });
    }
    return () => {
      send({ type: 'DISCONNECT' });
    };
  }, [token, send]);

  const status = state.matches('live.connecting')
    ? 'connecting'
    : state.matches('live.connected')
      ? 'connected'
      : state.matches('connectionLost')
        ? 'connection lost'
        : 'disconnected';

  const notifications = state.context.notifications;

  return (
    <aside className="realtime-feed" aria-label="Realtime notifications">
      <div className="realtime-feed-header">
        <h3>Realtime</h3>
        <span
          className={
            status === 'connected'
              ? 'status-badge status-badge-ok'
              : status === 'connecting'
                ? 'status-badge status-badge-warn'
                : 'status-badge status-badge-error'
          }
        >
          {status}
        </span>
      </div>
      {state.matches('connectionLost') && state.context.error !== null && (
        <p className="realtime-error" role="alert">
          {state.context.error}
        </p>
      )}
      {status !== 'connected' && status !== 'connecting' && token !== null && (
        <button
          type="button"
          className="realtime-reconnect"
          onClick={() => send({ type: 'CONNECT', token })}
        >
          Reconnect
        </button>
      )}
      {notifications.length === 0 ? (
        <p className="realtime-empty">No notifications yet.</p>
      ) : (
        <ul className="realtime-list">
          {notifications.map((notification) => (
            <li key={notification.id} className="realtime-item">
              <div className="realtime-item-header">
                <span className={`notification-kind notification-kind-${notification.kind}`}>
                  {notification.kind}
                  {notification.group !== null ? `: ${notification.group}` : ''}
                </span>
                <span className="timestamp">
                  {new Date(notification.receivedAt).toLocaleTimeString()}
                </span>
              </div>
              <div className="realtime-item-sender">
                {notification.senderId ?? 'service'}
              </div>
              <div className="realtime-item-content">{notification.content}</div>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
};
