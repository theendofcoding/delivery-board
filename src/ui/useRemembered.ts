import { useState } from 'react'
import { isNormalizedError, noThrowSync } from '../noThrow.ts'

const keyFor = (name: string): string => `plankeeper ${name}`

const read = (name: string): string | null => {
  const kept = noThrowSync(() => globalThis.localStorage.getItem(keyFor(name)))
  return isNormalizedError(kept) ? null : kept
}

/**
 * How someone likes to see a screen, kept in their browser. It is nobody else's business, so it is
 * not in the link. A browser can refuse to keep anything: then it lasts as long as the screen.
 */
export const useRemembered = (
  name: string,
  initial: string,
): [value: string, change: (value: string) => void] => {
  const [value, setValue] = useState(() => read(name) ?? initial)
  const change = (next: string): void => {
    setValue(next)
    // When the browser refuses, it still changes on screen.
    noThrowSync(() => {
      globalThis.localStorage.setItem(keyFor(name), next)
    })
  }
  return [value, change]
}
