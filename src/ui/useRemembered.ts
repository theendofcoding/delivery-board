import { useState } from 'react'

const keyFor = (name: string) => `delivery-board ${name}`

const read = (name: string): string | null => {
  try {
    return window.localStorage.getItem(keyFor(name))
  } catch {
    return null
  }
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
  const change = (next: string) => {
    setValue(next)
    try {
      window.localStorage.setItem(keyFor(name), next)
    } catch {
      // It still changes on screen.
    }
  }
  return [value, change]
}
