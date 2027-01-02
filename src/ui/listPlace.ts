/** Where a list goes that opens above everything, such as the one of a search field. */

/** From here on, a list that scrolls below its place is better than all of it above. */
const ENOUGH = 240
/** To its place, which can have a ring around it. */
const GAP = 6
/** To the edge of the window. */
const EDGE = 4

/** What the list belongs to. With a `width`, the list is as wide. */
type Edges = { left: number; top: number; bottom: number; width?: number }

/**
 * Keeps an open list below its place, or above it when there is no room, until someone calls what this
 * returns. `side` lasts as long as the list is open, so that a shorter one does not jump to the other
 * side.
 */
export const keepNear = (
  list: HTMLElement,
  edgesOf: () => Edges,
  side: { isAbove: boolean },
): (() => void) => {
  const place = (): void => {
    const { left, top, bottom, width } = edgesOf()
    // The keyboard of a phone covers a part of the window.
    const { offsetTop, height } = window.visualViewport ?? {
      offsetTop: 0,
      height: window.innerHeight,
    }
    const above = top - offsetTop
    const below = offsetTop + height - bottom
    const { scrollTop } = list
    list.style.maxHeight = ''
    if (width !== undefined) {
      list.style.width = `${width}px`
    }
    const needed = Math.min(list.offsetHeight, ENOUGH) + GAP + EDGE
    // It leaves its side only for more room.
    side.isAbove = side.isAbove ? above >= Math.min(needed, below) : below < Math.min(needed, above)
    list.style.maxHeight = `${Math.min(list.offsetHeight, (side.isAbove ? above : below) - GAP - EDGE)}px`
    // For a moment it was higher, which can scroll it back.
    list.scrollTop = scrollTop
    const most = document.documentElement.clientWidth - list.offsetWidth - EDGE
    list.style.left = `${Math.max(EDGE, Math.min(left, most))}px`
    list.style.top = `${side.isAbove ? top - list.offsetHeight - GAP : bottom + GAP}px`
  }
  place()
  const follow = ({ target }: Event): void => {
    // Its own scrolling moves nothing.
    if (target !== list) {
      place()
    }
  }
  window.addEventListener('scroll', follow, { capture: true })
  window.visualViewport?.addEventListener('resize', place)
  window.visualViewport?.addEventListener('scroll', place)
  return () => {
    window.removeEventListener('scroll', follow, { capture: true })
    window.visualViewport?.removeEventListener('resize', place)
    window.visualViewport?.removeEventListener('scroll', place)
  }
}
