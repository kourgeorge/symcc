// What the spec files here call from Node beyond src/hosts/node/env.d.ts, declared by hand (no @types/node).
declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...paths: string[]): string
}

// test.skip, for the slow tests skipped until they are made faster (T-1581)
declare module 'bun:test' {
  export namespace test {
    function skip(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void
  }
}
