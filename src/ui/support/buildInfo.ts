/** Build identity, injected by Vite (`define` in vite.config.ts): shown in the settings menu and in bug reports. */
declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT__: string;

export const BUILD = {
  version: __APP_VERSION__,
  commit: __APP_COMMIT__,
  built: __APP_BUILT__,
} as const;

/** « v0.1.0 · f889b76 ». */
export const BUILD_LABEL = `v${BUILD.version} · ${BUILD.commit}`;
