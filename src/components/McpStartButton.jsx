// Scaffolded UI: MCP server start button can live in Dev Pack or Settings.
// This file is a minimal working harness so the MCP button is reachable without
// changing CommandPill props today.
import { startMcpServer } from '../desktop/tauriBridge';

export function McpStartButton() {
  const onClick = () => {
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      void startMcpServer();
    }
  };
  return (
    <button
      type="button"
      aria-label="Start MCP server"
      onClick={onClick}
    >
      Start MCP Server
    </button>
  );
}
