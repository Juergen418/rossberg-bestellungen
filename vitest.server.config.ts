import { defineConfig } from 'vitest/config';

// Tests für Fachlogik und API (Node, lokale Postgres über @netlify/database-dev)
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
