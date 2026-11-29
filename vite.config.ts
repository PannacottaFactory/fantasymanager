import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Build identity shown in the game (settings menu, bug reports): package version, commit, build date. */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
function commit(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

// `base: './'` keeps every asset path relative, so the build works on GitHub Pages
// under /fantasymanager/ as well as locally.
export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT__: JSON.stringify(commit()),
    __APP_BUILT__: JSON.stringify(new Date().toISOString()),
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Season-long simulations are slow on CI machines.
    testTimeout: 120000,
  },
});
