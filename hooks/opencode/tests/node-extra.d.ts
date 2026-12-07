// What the spec files here call from Node beyond hosts/node/env.d.ts, declared by hand (no @types/node).
declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...paths: string[]): string
}
