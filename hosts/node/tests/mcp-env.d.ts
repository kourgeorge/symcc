// The one Node API hosts/node/mcp.ts needs beyond hosts/node/env.d.ts: the process's standard input (T-1679).
declare module 'node:process' {
  export const stdin: {
    setEncoding(encoding: 'utf8'): void
    on(event: 'data', fn: (chunk: string) => void): void
    on(event: 'end', fn: () => void): void
  }
}
