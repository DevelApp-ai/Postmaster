// Jest configuration for the Postmaster SPA unit tests (M11, TDS v2.0 §4.5).
// ts-jest transpiles the TypeScript sources to CommonJS so the tests run in
// the Node environment; the @json-subschema-form packages (ESM-only dist)
// are therefore imported type-only in the tested units and are exercised
// through the webpack production build in CI instead.
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          jsx: 'react',
          esModuleInterop: true,
        },
      },
    ],
  },
};
