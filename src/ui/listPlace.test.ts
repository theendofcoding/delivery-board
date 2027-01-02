// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { keepNear } from './listPlace.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The side of a list that has just opened. */
const opened = (): { isAbove: boolean } => ({ isAbove: false })

/** A list of this height in a window that is 600 high, next to a field of 40. */
const placed = (
  height: number,
  fieldTop: number,
  side: { isAbove: boolean } = opened(),
): string[] => {
  vi.stubGlobal('innerHeight', 600)
  const list = document.createElement('div')
  Object.defineProperty(list, 'offsetHeight', {
    get: () => {
      const most = list.style.maxHeight
      return most === '' ? height : Math.min(height, Number(most.replace('px', '')))
    },
  })
  keepNear(list, () => ({ left: 20, top: fieldTop, bottom: fieldTop + 40, width: 300 }), side)()
  const { top, maxHeight, width } = list.style
  return [top, maxHeight, width]
}

it('opens a list below its field, as wide as it', () => {
  expect(placed(200, 100)).toStrictEqual(['146px', '200px', '300px'])
})

it('makes a long list shorter before it goes above', () => {
  expect(placed(380, 300)).toStrictEqual(['346px', '250px', '300px'])
  expect(placed(380, 320)).toStrictEqual(['4px', '310px', '300px'])
})

it('keeps a list above when it gets shorter', () => {
  const side = opened()
  expect(placed(300, 450, side)[0]).toBe('144px')
  expect(placed(60, 450, side)[0]).toBe('384px')
  // A new one starts below.
  expect(placed(60, 450)[0]).toBe('496px')
})
