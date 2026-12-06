import { interpret, Interpreter } from 'xstate';
import type { State } from 'xstate';
import {
  AuthAdapter,
  AuthContext,
  AuthEvent,
  AuthSession,
  createAuthMachine,
} from './authMachine';

/**
 * Unit tests for the auth machine (M11 app-shell part, TDS v2.0 §4.5).
 * The adapter is stubbed; the machine owns the login lifecycle over it.
 */

const session: AuthSession = { token: 'token-1', userId: 'user-1', userName: 'lars' };

interface AdapterCalls {
  adapter: AuthAdapter;
  pair: { state: string; codeVerifier: string } | null;
}

function createAdapterStub(): AdapterCalls {
  const calls: AdapterCalls = {
    adapter: null as unknown as AdapterCalls['adapter'],
    pair: { state: 'state-1', codeVerifier: 'verifier-1' },
  };
  calls.adapter = {
    createAuthorizationRequest: jest.fn(async () => ({
      authorizationUrl: 'https://id.example.org/oauth/v2/authorize?response_type=code',
      state: 'state-1',
      codeVerifier: 'verifier-1',
    })),
    savePkcePair: jest.fn(),
    loadPkcePair: () => calls.pair,
    clearPkcePair: jest.fn(() => {
      calls.pair = null;
    }),
    exchangeCode: jest.fn(async () => session),
    saveSession: jest.fn(),
    restoreSession: jest.fn(() => null),
  };
  return calls;
}

type MachineService = Interpreter<AuthContext, any, AuthEvent, any, any>;

function waitForState(
  service: MachineService,
  predicate: (state: State<AuthContext, AuthEvent>) => boolean,
  timeoutMs = 2000,
): Promise<State<AuthContext, AuthEvent>> {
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

function startMachine(calls: AdapterCalls): MachineService {
  return interpret(createAuthMachine(calls.adapter)).start();
}

describe('createAuthMachine', () => {
  it('starts a persisted session through RESTORE without re-saving it', () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'RESTORE', session });
    const state = service.state;

    // Assert
    expect(state.matches('authenticated')).toBe(true);
    expect(state.context.session).toEqual(session);
    expect(calls.adapter.saveSession).not.toHaveBeenCalled();
    service.stop();
  });

  it('builds the PKCE request on LOGIN, persists the pair and reaches redirecting', async () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'LOGIN' });
    const state = await waitForState(service, (s) => s.matches('redirecting'));

    // Assert
    expect(state.context.authorizationUrl).toContain('response_type=code');
    expect(calls.adapter.savePkcePair).toHaveBeenCalledWith('state-1', 'verifier-1');
    service.stop();
  });

  it('reaches loginError when the authorization request fails', async () => {
    // Arrange
    const calls = createAdapterStub();
    calls.adapter.createAuthorizationRequest = jest.fn(async () => {
      throw new Error('Zitadel unreachable');
    });
    const service = startMachine(calls);

    // Act
    service.send({ type: 'LOGIN' });
    const state = await waitForState(service, (s) => s.matches('loginError'));

    // Assert
    expect(state.context.error).toBe('Zitadel unreachable');
    service.stop();
  });

  it('continues the PKCE flow from a matching redirect callback', async () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CODE_RECEIVED', code: 'code-1', state: 'state-1' });
    const state = await waitForState(service, (s) => s.matches('authenticated'));

    // Assert
    expect(calls.adapter.exchangeCode).toHaveBeenCalledWith('code-1', 'verifier-1');
    expect(state.context.session).toEqual(session);
    expect(calls.adapter.saveSession).toHaveBeenCalledWith(session);
    expect(calls.adapter.clearPkcePair).toHaveBeenCalled();
    service.stop();
  });

  it('rejects a redirect callback whose state does not match the persisted pair', () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CODE_RECEIVED', code: 'code-1', state: 'forged' });
    const state = service.state;

    // Assert
    expect(state.matches('loginError')).toBe(true);
    expect(state.context.error).toContain('mismatch');
    expect(calls.adapter.exchangeCode).not.toHaveBeenCalled();
    service.stop();
  });

  it('reaches loginError and clears the pair when the code exchange fails', async () => {
    // Arrange
    const calls = createAdapterStub();
    calls.adapter.exchangeCode = jest.fn(async () => {
      throw new Error('invalid_grant');
    });
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CODE_RECEIVED', code: 'code-1', state: 'state-1' });
    const state = await waitForState(service, (s) => s.matches('loginError'));

    // Assert
    expect(state.context.error).toBe('invalid_grant');
    expect(calls.adapter.clearPkcePair).toHaveBeenCalled();

    // Retry from loginError goes back through LOGIN.
    calls.adapter.createAuthorizationRequest = jest.fn(async () => ({
      authorizationUrl: 'https://id.example.org/oauth/v2/authorize?retry=1',
      state: 'state-2',
      codeVerifier: 'verifier-2',
    }));
    service.send({ type: 'LOGIN' });
    const retryState = await waitForState(service, (s) => s.matches('redirecting'));
    expect(retryState.context.authorizationUrl).toContain('retry=1');
    service.stop();
  });

  it('enters a development session through LOGIN_DEV_TOKEN and persists it', () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'LOGIN_DEV_TOKEN', session });
    const state = service.state;

    // Assert
    expect(state.matches('authenticated')).toBe(true);
    expect(state.context.session).toEqual(session);
    expect(calls.adapter.saveSession).toHaveBeenCalledWith(session);

    // Sign out clears the persisted session and returns to anonymous.
    service.send({ type: 'LOGOUT' });
    expect(service.state.matches('anonymous')).toBe(true);
    expect(service.state.context.session).toBeNull();
    expect(calls.adapter.saveSession).toHaveBeenCalledWith(null);
    service.stop();
  });

  it('surfaces callback errors through CALLBACK_ERROR', () => {
    // Arrange
    const calls = createAdapterStub();
    const service = startMachine(calls);

    // Act
    service.send({ type: 'CALLBACK_ERROR', message: 'access_denied' });

    // Assert
    expect(service.state.matches('loginError')).toBe(true);
    expect(service.state.context.error).toBe('access_denied');
    service.stop();
  });
});
