// test.skip, for the slow tests skipped until they are made faster (T-1581); the rest of bun:test is declared in
// src/hosts/node/env.d.ts.
declare module 'bun:test' {
  export namespace test {
    function skip(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void
  }
}
