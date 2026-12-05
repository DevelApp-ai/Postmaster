import React, { useState } from 'react';
import { FormLogic, useEngine } from '@json-subschema-form/react';
import type { JsonSchema, SubmitResult } from '@json-subschema-form/core';

/**
 * Props of the data-entry form rendered from a plugin's JSON Schema (M11,
 * TDS v2.0 §4.5): the schema itself, optional initial data, an optional
 * uiSchema, and an optional callback invoked with the submit result.
 */
export interface SchemaFormProps {
  schema: JsonSchema;
  initialData?: unknown;
  uiSchema?: Record<string, unknown>;
  onSubmitted?: (result: SubmitResult) => void;
}

/**
 * Submit panel rendered inside FormLogic (json-subschema-form React
 * adapter). Submits the current engine state and reports the result.
 */
const SubmitPanel: React.FC<{ onSubmitted?: (result: SubmitResult) => void }> = ({ onSubmitted }) => {
  const engine = useEngine();
  const [result, setResult] = useState<SubmitResult | null>(null);

  const handleSubmit = () => {
    const submitResult = engine.submit();
    setResult(submitResult);
    onSubmitted?.(submitResult);
  };

  return (
    <div className="jsf-submit-panel">
      <button type="button" className="jsf-submit" onClick={handleSubmit}>
        Submit
      </button>
      {result !== null && (
        <pre className={result.ok ? 'jsf-result-ok' : 'jsf-result-invalid'} aria-live="polite">
          {JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
};

/**
 * Schema-driven data-entry form (M11, TDS v2.0 §4.5). Renders the
 * json-subschema-form React adapter with the given schema and reports
 * submit results through the optional onSubmitted callback.
 */
export const SchemaForm: React.FC<SchemaFormProps> = ({ schema, initialData, uiSchema, onSubmitted }) => (
  <FormLogic schema={schema} initialData={initialData} uiSchema={uiSchema}>
    <SubmitPanel onSubmitted={onSubmitted} />
  </FormLogic>
);
