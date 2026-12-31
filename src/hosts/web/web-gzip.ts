// T-2176: the front's gzip (T-2031) and request-header reading, split from web-front.ts.

import type { IncomingMessage, ServerResponse } from 'node:http'
// @ts-ignore: the root and extension typechecks see node types differently (one has node:zlib, one not); typed below (T-2031)
import * as nodeZlib from 'node:zlib'

/** A request header's value (the first, when it came twice). */
export const header = (req: IncomingMessage, name: string): string | undefined => {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}

/** T-2031: the browser's Accept-Encoding takes gzip (by name or `*`, with a q above 0) */
export function acceptsGzip(req: IncomingMessage): boolean {
  let star = false
  for (const part of (header(req, 'accept-encoding') ?? '').toLowerCase().split(',')) {
    const [name = '', ...params] = part.split(';').map(s => s.trim())
    const q = params.find(p => p.startsWith('q='))
    const ok = q === undefined || Number(q.slice(2)) > 0
    if (name === 'gzip' || name === 'x-gzip') return ok
    if (name === '*') star = ok
  }
  return star
}
/** T-2031: the types worth gzipping (fonts and pictures are packed already) */
export const packs = (type: string) => /^(text\/|application\/json|image\/svg)/.test(type)
export type Gzip = {
  write(text: string): boolean
  flush(kind: number): void
  end(): void
  destroy(): void
  pipe(to: ServerResponse): void
  on(event: 'error', fn: () => void): void
  readonly destroyed: boolean
  readonly writableEnded: boolean
}
export const zlib = nodeZlib as { constants: { Z_SYNC_FLUSH: number }; createGzip(): Gzip; gzipSync(body: string | Uint8Array): Uint8Array }
