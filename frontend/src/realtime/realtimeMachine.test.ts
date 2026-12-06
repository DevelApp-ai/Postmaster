import { interpret, Interpreter } from 'xstate';
import type { State } from 'xstate';
import {
  NOTIFICATION_LIMIT,
  RealtimeConnectionFactory,
  RealtimeContext,
  RealtimeEvent,
  RealtimeNotification,
  createRealtimeMachine,
} from './realtimeMachine';

/**
 * Unit tests for the realtime machine (M11 app-shell part, TDS v2.0
 * §4.4/§4.5). The connection factory is faked; the machine owns the hub
 * connection lifecycle over it.
 */

function notification(id: string): RealtimeNotification {
  return {
    id,
    kind: 'user',
    group: null,
    senderId: 'service-1',
    content: `message ${id}`,
    receivedAt: '2026-12-06T10:00:00.000Z',
  };
}

interface FactoryCalls {
  factory: RealtimeConnectionFactory;
  started: jest.Mock;
  stopped: jest.Mock;
  onNotification: ((notification: RealtimeNotification) => void) | null;
  onClosed: ((error: string | null) => void) | null;
}

function createFactoryStub(startSucceeds = true): FactoryCalls {
  const calls: FactoryCalls = {
    factory: null as unknown as RealtimeConnectionFactory,
    started: jest.fn(),
    stopped: jest.fn(),
    onNotification: null,
    onClosed: null,
  };
  calls.factory = (_token, onNotification, onClosed) => {
    calls.onNotification = onNotification;
    calls.onClosed = onClosed;
    return {
      start: calls.started.mockImplementation(async () => {
        if (!startSucceeds) {
          throw new Error('hub unreachable');
        }
      }),
      stop: calls.stopped.mockResolvedValue(undefined),
    };
  };
  return calls;
}

type MachineService = Interpreter<RealtimeContext, any, RealtimeEvent, any, any>;

function waitForState(
  service: MachineService,
  predicate: (state: State<RealtimeContext, RealtimeEvent>) => boolean,
  timeoutMs = 2000,
): Promise<State<RealtimeContext, RealtimeEvent>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for state; current: ${service.state.toStrings()}`));
    }, timeoutMs);
    service.onTransition((state) => {
      if (predicate(state)) {
        clearTimeout(timer);
        resolve(state);
      }
    });
  });
}

function startMachine(calls: FactoryCalls): MachineService {
  return interpret(createRealtimeMachine(calls.factory)).start();
}

describe('createRealtimeMachine', () => {
  it('connects on CONNECT and reaches connected', async () => {
    // Arrange
    const calls = createFactoryStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CONNECT', token: 'token-1' });
    const state = await waitForState(service, (s) => s.matches('live.connected'));

    // Assert
    expect(calls.started).toHaveBeenCalledTimes(1);
    expect(state.context.token).toBe('token-1');
    service.stop();
  });

  it('reaches connectionLost with the error when the hub rejects the start', async () => {
    // Arrange
    const calls = createFactoryStub(false);
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CONNECT', token: 'token-1' });
    const state = await waitForState(service, (s) => s.matches('connectionLost'));

    // Assert
    expect(state.context.error).toBe('hub unreachable');
    service.stop();
  });

  it('appends notifications in the connected state', async () => {
    // Arrange
    const calls = createFactoryStub();
    const service = startMachine(calls);
    service.send({ type: 'CONNECT', token: 'token-1' });
    await waitForState(service, (s) => s.matches('live.connected'));

    // Act
    calls.onNotification?.(notification('n-1'));
    calls.onNotification?.(notification('n-2'));

    // Assert
    expect(service.state.context.notifications.map((n) => n.id)).toEqual(['n-1', 'n-2']);
    service.stop();
  });

  it('keeps only the newest NOTIFICATION_LIMIT notifications', async () => {
    // Arrange
    const calls = createFactoryStub();
    const service = startMachine(calls);
    service.send({ type: 'CONNECT', token: 'token-1' });
    await waitForState(service, (s) => s.matches('live.connected'));

    // Act
    for (let i = 0; i < NOTIFICATION_LIMIT + 5; i++) {
      calls.onNotification?.(notification(`n-${i}`));
    }

    // Assert
    const ids = service.state.context.notifications.map((n) => n.id);
    expect(ids).toHaveLength(NOTIFICATION_LIMIT);
    expect(ids[0]).toBe('n-5');
    expect(ids[NOTIFICATION_LIMIT - 1]).toBe(`n-${NOTIFICATION_LIMIT + 4}`);
    service.stop();
  });

  it('drops to connectionLost when the connection closes and reconnects on CONNECT', async () => {
    // Arrange
    const calls = createFactoryStub();
    const service = startMachine(calls);
    service.send({ type: 'CONNECT', token: 'token-1' });
    await waitForState(service, (s) => s.matches('live.connected'));

    // Act
    calls.onClosed?.('socket closed');
    const lostState = await waitForState(service, (s) => s.matches('connectionLost'));

    // Assert
    expect(lostState.context.error).toBe('socket closed');
    expect(calls.stopped).toHaveBeenCalledTimes(1);

    // Reconnect from connectionLost builds a fresh connection.
    service.send({ type: 'CONNECT', token: 'token-2' });
    const reconnected = await waitForState(service, (s) => s.matches('live.connected'));
    expect(reconnected.context.token).toBe('token-2');
    expect(calls.started).toHaveBeenCalledTimes(2);
    service.stop();
  });

  it('stops the connection when DISCONNECT is sent', async () => {
    // Arrange
    const calls = createFactoryStub();
    const service = startMachine(calls);
    service.send({ type: 'CONNECT', token: 'token-1' });
    await waitForState(service, (s) => s.matches('live.connected'));

    // Act
    service.send({ type: 'DISCONNECT' });
    const state = await waitForState(service, (s) => s.matches('disconnected'));

    // Assert
    expect(state.context.token).toBeNull();
    expect(calls.stopped).toHaveBeenCalledTimes(1);
    service.stop();
  });
});
