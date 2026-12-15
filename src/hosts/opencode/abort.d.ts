// AbortSignal and AbortController (a tool's signal, question.ts, T-1423), declared by hand as src/hosts/node/env.d.ts does
// for the rest, so src/hosts/opencode/tsconfig.json type-checks with no @types/node. Only what is used is declared.
interface AbortSignal {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void
}
interface AbortController {
  readonly signal: AbortSignal
  abort(reason?: unknown): void
}
declare var AbortController: { new (): AbortController }
declare var AbortSignal: { any(signals: AbortSignal[]): AbortSignal }
