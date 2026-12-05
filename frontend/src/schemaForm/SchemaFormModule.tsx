import React, { useEffect, useMemo } from 'react';
import { useMachine } from '@xstate/react';
import { createSchemaFormMachine } from './schemaFormMachine';
import { SchemaForm } from './SchemaForm';
import type { SchemaGatewayClient } from '../api/schemaGateway';
import type { SubmitResult } from '@json-subschema-form/core';

/**
 * Props of SchemaFormModule: the BFF schema gateway client, the module id
 * whose form is rendered, and optional initial data for the form.
 */
export interface SchemaFormModuleProps {
  gateway: SchemaGatewayClient;
  moduleId: string;
  initialData?: unknown;
}

/**
 * Module data-entry form (M11, TDS v2.0 §4.5). Fetches the module's JSON
 * Schema from the BFF schema gateway, owns the load lifecycle via an XState
 * machine (loading / retryable error / ready), and renders the data-entry
 * form through the json-subschema-form React adapter once loaded.
 */
export const SchemaFormModule: React.FC<SchemaFormModuleProps> = ({ gateway, moduleId, initialData }) => {
  const machine = useMemo(
    () => createSchemaFormMachine((id) => gateway.getModuleSchema(id)),
    [gateway],
  );
  const [state, send] = useMachine(machine);

  useEffect(() => {
    send({ type: 'LOAD', moduleId, initialData });
  }, [gateway, moduleId, send]);

  if (state.matches('loading')) {
    return <p className="jsf-status">Loading form for "{moduleId}"…</p>;
  }

  if (state.matches('loadError')) {
    return (
      <div className="jsf-load-error">
        <p>Could not load the "{moduleId}" form: {state.context.loadError}</p>
        <button type="button" onClick={() => send({ type: 'RETRY' })}>
          Retry
        </button>
      </div>
    );
  }

  const { schema } = state.context;
  if (schema === null) {
    return null;
  }

  return (
    <section className="jsf-module">
      <h2>{(schema.title as string | undefined) ?? moduleId}</h2>
      <SchemaForm
        schema={schema}
        initialData={state.context.initialData}
        onSubmitted={(result: SubmitResult) => send({ type: 'SUBMITTED', result })}
      />
    </section>
  );
};
