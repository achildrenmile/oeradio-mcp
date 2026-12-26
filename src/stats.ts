/**
 * Counts tool calls. Only tool name and number: no questions, no addresses, no sessions.
 * The numbers start at zero with the server; the log lines "[tool] name" keep the history.
 */

const since = new Date().toISOString();
const calls = new Map<string, number>();

/** body: one JSON-RPC message or a batch */
export function countToolCalls(body: unknown, knownTools: readonly string[]): void {
  for (const message of Array.isArray(body) ? body : [body]) {
    if (message?.method !== "tools/call") continue;
    const name = knownTools.includes(message.params?.name) ? (message.params.name as string) : "unknown";
    calls.set(name, (calls.get(name) ?? 0) + 1);
    console.log(`[tool] ${name}`);
  }
}

export function getStats() {
  const tools = Object.fromEntries([...calls].sort((a, b) => b[1] - a[1]));
  return { since, total: [...calls.values()].reduce((a, b) => a + b, 0), tools };
}
