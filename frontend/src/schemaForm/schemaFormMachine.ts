import { createMachine, assign } from 'xstate';
import type { JsonSchema, SubmitResult } from '@json-subschema-form/core';

/**
 * Context of the schema-form machine: which module's form is loaded, the
 * fetched JSON Schema, the data-entry submit result, and the load error.
 */
export interface SchemaFormContext {
  moduleId: string | null;
  initialData: unknown;
  schema: JsonSchema | null;
  loadError: string | null;
  submitResult: SubmitResult | null;
}

/**
 * Events driving the schema-form machine (M11, TDS v2.0 §4.5).
 */
export type SchemaFormEvent =
  | { type: 'LOAD'; moduleId: string; initialData?: unknown }
  | { type: 'RETRY' }
  | { type: 'SUBMITTED'; result: SubmitResult }
  | { type: 'RESET' };

/**
 * The schema loader used by the machine's loading state; supplied by the
 * caller (the schema gateway client in the app, a stub in tests).
 */
export type SchemaLoader = (moduleId: string) => Promise<JsonSchema>;

/**
 * Creates the XState machine owning the module-form lifecycle (M11, TDS
 * v2.0 §4.5): idle -LOAD-> loading -(schema)-> ready -SUBMITTED-> submitted,
 * with a retryable loadError state when the schema gateway fails.
 */
export function createSchemaFormMachine(loadSchema: SchemaLoader) {
  return createMachine<SchemaFormContext, SchemaFormEvent>(
    {
      id: 'schemaForm',
      initial: 'idle',
      context: {
        moduleId: null,
        initialData: undefined,
        schema: null,
        loadError: null,
        submitResult: null,
      },
      states: {
        idle: {
          on: {
            LOAD: {
              target: 'loading',
              actions: assign({
                moduleId: (_, event) => event.moduleId,
                initialData: (_, event) => event.initialData,
                schema: (_, __) => null,
                loadError: (_, __) => null,
                submitResult: (_, __) => null,
              }),
            },
          },
        },
        loading: {
          invoke: {
            src: (context) => loadSchema(context.moduleId as string),
            onDone: {
              target: 'ready',
              actions: assign({
                schema: (_, event) => event.data,
                loadError: (_, __) => null,
              }),
            },
            onError: {
              target: 'loadError',
              actions: assign({
                loadError: (_, event) => String(event.data?.message ?? event.data),
              }),
            },
          },
        },
        loadError: {
          on: {
            RETRY: {
              target: 'loading',
              actions: assign({ loadError: (_, __) => null }),
            },
          },
        },
        ready: {
          on: {
            SUBMITTED: {
              target: 'submitted',
              actions: assign({ submitResult: (_, event) => event.result }),
            },
            LOAD: {
              target: 'loading',
              actions: assign({
                moduleId: (_, event) => event.moduleId,
                initialData: (_, event) => event.initialData,
                schema: (_, __) => null,
                loadError: (_, __) => null,
                submitResult: (_, __) => null,
              }),
            },
          },
        },
        submitted: {
          on: {
            RESET: {
              target: 'ready',
              actions: assign({ submitResult: (_, __) => null }),
            },
            LOAD: {
              target: 'loading',
              actions: assign({
                moduleId: (_, event) => event.moduleId,
                initialData: (_, event) => event.initialData,
                schema: (_, __) => null,
                loadError: (_, __) => null,
                submitResult: (_, __) => null,
              }),
            },
          },
        },
      },
    },
  );
}
