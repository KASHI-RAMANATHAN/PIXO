import { vi } from 'vitest';

// Minimal Tauri internals shim; tests use @tauri-apps/api/mocks to override invoke.
if (!window.__TAURI_INTERNALS__) {
  window.__TAURI_INTERNALS__ = { invoke: async () => null };
}
