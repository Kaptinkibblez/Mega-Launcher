import { defineConfig } from 'vitest/config';

// Runs inside Electron's Node (ELECTRON_RUN_AS_NODE=1) so better-sqlite3,
// which is rebuilt against Electron's ABI, can be loaded.
export default defineConfig({
  test: {
    include: ['tests/**/*.electron.test.ts'],
    environment: 'node',
    pool: 'forks',
  },
});
