// The few Node/Bun APIs src/hosts/web/ (and ../vscode/extension/src/engine.ts, which it runs serve with) use, written by
// hand so the folder type-checks in the main tsconfig.json (scripts/typecheck.sh) with no @types/node or bun-types
// installed, as src/hosts/node/env.d.ts does for that folder. Only what is used is declared: add a line when one more is.

declare const process: {
  env: Record<string, string | undefined>
  execPath: string
  platform: string
  /** bun: set under bun only */
  versions?: { bun?: string }
  argv: string[]
  pid: number
  exitCode?: number
  stdout: { write(text: string): boolean }
  stderr: { write(text: string): boolean }
  on(event: 'SIGINT' | 'SIGTERM', fn: () => void): void
  exit(code?: number): never
  cwd(): string
  uptime(): number
  kill(pid: number, signal?: string | number): true
}
interface ImportMeta {
  url: string
  /** Bun: this file is the one run */
  main?: boolean
}
declare class URL {
  constructor(url: string, base?: string)
  readonly pathname: string
  readonly searchParams: { get(name: string): string | null; has(name: string): boolean; delete(name: string): void; toString(): string }
}
type TimerId = { readonly __timer: unique symbol }
declare function setTimeout(fn: () => void, ms?: number): TimerId
declare function clearTimeout(id: TimerId | undefined): void
declare function setInterval(fn: () => void, ms?: number): TimerId
declare function clearInterval(id: TimerId | undefined): void

declare module 'node:child_process' {
  type Readable = { on(event: 'data', fn: (chunk: { toString(): string }) => void): void }
  type Writable = { write(text: string): boolean; on(event: 'error', fn: (err: Error) => void): void }
  export type ChildProcess = {
    pid?: number
    stdout: Readable | null
    stderr: Readable | null
    stdin: Writable | null
    kill(signal?: string): boolean
    unref(): void
    on(event: 'exit', fn: (code: number | null, signal: string | null) => void): void
    on(event: 'error', fn: (err: Error) => void): void
    once(event: 'exit', fn: () => void): void
  }
  export function spawn(cmd: string, args: readonly string[], options: { cwd?: string; env?: Record<string, string | undefined>; detached?: boolean; stdio?: readonly ('pipe' | 'ignore' | 'inherit' | number)[] | 'ignore' }): ChildProcess
  export function spawnSync(cmd: string, args: readonly string[], options: { cwd?: string; env?: Record<string, string | undefined>; encoding: 'utf8'; timeout?: number }): { status: number | null; stdout: string; stderr: string }
}

declare module 'node:fs' {
  export function openSync(path: string, flags: 'w' | 'a', mode?: number): number
  export function chmodSync(path: string, mode: number): void
  export function closeSync(fd: number): void
  export function realpathSync(path: string): string
  export function mkdirSync(path: string, options: { recursive: true }): string | undefined
}

declare module 'node:readline' {
  export function createInterface(options: { input: { on(event: 'data', fn: (chunk: { toString(): string }) => void): void } }): { on(event: 'line', fn: (line: string) => void): void }
}

declare module 'node:http' {
  export type IncomingMessage = {
    method?: string
    url?: string
    headers: Record<string, string | string[] | undefined>
    socket?: { remoteAddress?: string }
    on(event: 'data', fn: (chunk: { length: number; toString(): string }) => void): void
    on(event: 'end' | 'close', fn: () => void): void
    on(event: 'error', fn: (err: Error) => void): void
    destroy(): void
  }
  export type ServerResponse = {
    writeHead(status: number, headers?: Record<string, string>): void
    write(text: string | Uint8Array): boolean
    end(body?: string | Uint8Array): void
    on(event: 'close', fn: () => void): void
  }
  export type Server = {
    listen(port: number, host: string, fn: () => void): void
    address(): { port: number; address?: string } | string | null
    close(fn?: (err?: Error) => void): void
    closeAllConnections?(): void
    on(event: 'error', fn: (err: Error) => void): void
    off(event: 'error', fn: (err: Error) => void): void
  }
  export function createServer(fn: (req: IncomingMessage, res: ServerResponse) => void): Server
}

declare module 'node:net' {
  export function connect(options: { host: string; port: number }): {
    once(event: 'connect', fn: () => void): void
    once(event: 'error', fn: (err: Error) => void): void
    destroy(): void
  }
}

declare module 'node:crypto' {
  export function randomBytes(n: number): { toString(encoding: 'hex' | 'base64'): string }
}

declare module 'node:fs/promises' {
  export function readFile(path: string): Promise<Uint8Array>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, text: string, encoding?: 'utf8' | { mode?: number }): Promise<void>
  export function chmod(path: string, mode: number): Promise<void>
  export function stat(path: string): Promise<{ mode: number }>
  export function realpath(path: string): Promise<string>
  export function rename(from: string, to: string): Promise<void>
  export function unlink(path: string): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
  export function mkdir(path: string, options: { recursive: true }): Promise<string | undefined>
  export function rm(path: string, options: { recursive: true; force: true }): Promise<void>
}

declare module 'node:os' {
  export function tmpdir(): string
  export function hostname(): string
  export function homedir(): string
  export function networkInterfaces(): Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>
}

declare module 'node:path' {
  export const sep: string
  export const delimiter: string
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export function dirname(path: string): string
  export function basename(path: string): string
  export function extname(path: string): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}

declare module 'bun:test' {
  export function test(name: string, fn: () => unknown | Promise<unknown>, timeoutMs?: number): void
  export function afterAll(fn: () => unknown | Promise<unknown>): void
  export function expect(value: unknown): {
    toBe(v: unknown): void
    toEqual(v: unknown): void
    toContain(v: unknown): void
    toMatch(v: RegExp | string): void
    toBeDefined(): void
    not: { toBe(v: unknown): void; toContain(v: unknown): void }
  }
}

