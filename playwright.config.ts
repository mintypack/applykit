import { defineConfig } from '@playwright/test';
import path from 'node:path';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
  // Directory written by `wxt build --mode e2e`
  metadata: { extensionPath: path.resolve('.output/chrome-mv3-e2e') },
});
