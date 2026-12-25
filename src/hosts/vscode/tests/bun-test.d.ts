// The part of bun:test these tests use, written by hand so the folder type-checks with no bun-types installed.

declare module 'bun:test' {
  export function describe(name: string, fn: () => void): void
  export function test(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void
  export namespace test {
    function skip(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void
    function skipIf(condition: boolean): (name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number) => void
  }
  /** sets what Date.now() answers (no argument: the real time again) */
  export function setSystemTime(time?: Date | number): void
  export function afterAll(fn: () => unknown | Promise<unknown>): void
  export const mock: {
    module(specifier: string, factory: () => Record<string, unknown> | Promise<Record<string, unknown>>): void
  }
  export function expect(value: unknown): {
    toBe(v: unknown): void
    toBeDefined(): void
    toBeTruthy(): void
    toBeUndefined(): void
    toBeNull(): void
    toEqual(v: unknown): void
    toMatchObject(v: unknown): void
    toContain(v: unknown): void
    toMatch(v: RegExp | string): void
    toBeGreaterThan(v: number): void
    toBeGreaterThanOrEqual(v: number): void
    not: { toBe(v: unknown): void; toContain(v: unknown): void; toMatch(v: RegExp | string): void }
  }
}
