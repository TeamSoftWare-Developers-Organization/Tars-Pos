// Browser/WebView no-op shim for Node-only modules (dotenv, pg)
// Database queries in the Tauri desktop app run through Rust commands (invoke),
// while Node-side scripts/tests (tsx, vitest) use the real pg & dotenv packages.
export class Pool {
  constructor(_config?: unknown) {}
  async query() {
    return { rows: [] };
  }
  async connect() {
    return { query: async () => ({ rows: [] }), release: () => {} };
  }
  async end() {}
}

export function config() {
  return { parsed: {} };
}

export default { Pool, config };
