/**
 * A value shared by every copy of symcc loaded in this process, kept on globalThis under `key` (the key must stay the
 * same across copies). Made with `make` the first time, or when what is there fails `isIt` (a wrong type).
 */
export function processShared<T>(key: string, isIt: (x: unknown) => boolean, make: () => T): T {
  const g = globalThis as unknown as Record<string, unknown>
  if (!isIt(g[key])) g[key] = make()
  return g[key] as T
}

export const isSet = (x: unknown) => x instanceof Set
export const isMap = (x: unknown) => x instanceof Map
export const isString = (x: unknown) => typeof x === 'string'
