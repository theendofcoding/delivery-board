// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { keepNear, placeInSight } from './listPlace.ts'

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

/** A list of 20 options of 50 each that shows 200 of them, below a text of 40. */
const scrolledTo = (scrollTop: number, height = 240): HTMLElement => {
  const list = document.createElement('div')
  const text = document.createElement('p')
  const options = Array.from({ length: 20 }, () => document.createElement('button'))
  list.append(text, ...options)
  Object.defineProperty(text, 'offsetHeight', { value: 40 })
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, height))
  for (const [index, option] of options.entries()) {
    option.setAttribute('role', 'option')
    vi.spyOn(option, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 140 + index * 50 - scrollTop, 300, 50),
    )
  }
  list.scrollTop = scrollTop
  return list
}

it('goes on from what is in sight when someone has scrolled away from the active one', () => {
  expect(placeInSight(scrolledTo(0), 0)).toBeNull()
  expect(placeInSight(scrolledTo(0), -1)).toBeNull()
  // Some of it still shows.
  expect(placeInSight(scrolledTo(20), 0)).toBeNull()
  // The text covers it.
  expect(placeInSight(scrolledTo(60), 0)).toBe(2)
  expect(placeInSight(scrolledTo(500), 0)).toBe(10)
  expect(placeInSight(scrolledTo(500), -1)).toBe(10)
  expect(placeInSight(scrolledTo(0), 15)).toBe(0)
  // One that is higher than the list, where no other one starts.
  expect(placeInSight(scrolledTo(510, 70), 0)).toBe(10)
})
