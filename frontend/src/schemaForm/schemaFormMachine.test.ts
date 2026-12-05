
import { interpret, Interpreter } from 'xstate';
import type { State } from 'xstate';
import { createSchemaFormMachine, SchemaFormContext, SchemaFormEvent } from './schemaFormMachine';
import type { JsonSchema, SubmitResult } from '@json-subschema-form/core';

/**
 * Unit tests for the schema-form XState machine (M11, TDS v2.0 §4.5). The
 * loader is stubbed; jsf types are imported type-only so the unit tests stay
 * CommonJS-safe under ts-jest (the jsf packages are ESM-only).
 */

const testSchema: JsonSchema = {
  type: 'object',
  title: 'Products',
  properties: {
    name: { type: 'string' },
  },
};

const okResult: SubmitResult = { ok: true, errors: [], data: { name: 'bolt' } };

type MachineService = Interpreter<SchemaFormContext, any, SchemaFormEvent, any, any>;

/**
 * Resolves when the interpreter reaches a state matching the predicate.
 * Uses real timers; the interpreters resolve invoked promises on the
 * microtask queue, so the default timeout is generous, not slow.
 */
function waitForState(
  service: MachineService,
  predicate: (state: State<SchemaFormContext, SchemaFormEvent>) => boolean,
  timeoutMs = 2000,
): Promise<State<SchemaFormContext, SchemaFormEvent>> {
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

function startMachine(loadSchema: (moduleId: string) => Promise<JsonSchema>): MachineService {
  const machine = createSchemaFormMachine(loadSchema);
  return interpret(machine).start();
}

describe('createSchemaFormMachine', () => {
  it('loads the schema and reaches ready with the schema stored', async () => {
    // Arrange
    const service = startMachine(async () => testSchema);

    // Act
    service.send({ type: 'LOAD', moduleId: 'products', initialData: { name: '' } });
    const state = await waitForState(service, (s) => s.matches('ready'));

    // Assert
    expect(state.context.schema).toBe(testSchema);
    expect(state.context.moduleId).toBe('products');
    expect(state.context.initialData).toEqual({ name: '' });
    service.stop();
  });

  it('reaches loadError with the loader message when loading fails', async () => {
    // Arrange
    const service = startMachine(async () => {
      throw new Error('gateway unreachable');
    });

    // Act
    service.send({ type: 'LOAD', moduleId: 'products' });
    const state = await waitForState(service, (s) => s.matches('loadError'));

    // Assert
    expect(state.context.loadError).toBe('gateway unreachable');
    expect(state.context.schema).toBeNull();
    service.stop();
  });

  it('retries a failed load when RETRY is sent', async () => {
    // Arrange
    let attempts = 0;
    const service = startMachine(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('first attempt fails');
      }
      return testSchema;
    });

    // Act
    service.send({ type: 'LOAD', moduleId: 'products' });
    await waitForState(service, (s) => s.matches('loadError'));
    service.send({ type: 'RETRY' });
    const state = await waitForState(service, (s) => s.matches('ready'));

    // Assert
    expect(attempts).toBe(2);
    expect(state.context.schema).toBe(testSchema);
    expect(state.context.loadError).toBeNull();
    service.stop();
  });

  it('stores the submit result and reaches submitted', async () => {
    // Arrange
    const service = startMachine(async () => testSchema);
    service.send({ type: 'LOAD', moduleId: 'products' });
    await waitForState(service, (s) => s.matches('ready'));

    // Act
    service.send({ type: 'SUBMITTED', result: okResult });
    const state = await waitForState(service, (s) => s.matches('submitted'));

    // Assert
    expect(state.context.submitResult).toBe(okResult);
    service.stop();
  });

  it('returns to ready with a cleared result when RESET is sent', async () => {
    // Arrange
    const service = startMachine(async () => testSchema);
    service.send({ type: 'LOAD', moduleId: 'products' });
    await waitForState(service, (s) => s.matches('ready'));
    service.send({ type: 'SUBMITTED', result: okResult });
    await waitForState(service, (s) => s.matches('submitted'));

    // Act
    service.send({ type: 'RESET' });
    const state = await waitForState(service, (s) => s.matches('ready'));

    // Assert
    expect(state.context.submitResult).toBeNull();
    expect(state.context.schema).toBe(testSchema);
    service.stop();
  });
});
