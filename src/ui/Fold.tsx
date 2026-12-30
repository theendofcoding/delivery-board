/** Shows the start of a long text, and the rest for whoever wants it. */
import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react'

/** In pixels. The stylesheet shows 200 of them, and hiding less than a few lines helps nobody. */
const LONG = 300

export const Fold = ({
  startsOpen,
  children,
}: {
  /** For someone who was in the whole text a moment ago. */
  startsOpen: boolean
  children: ReactNode
}): ReactElement => {
  const ref = useRef<HTMLDivElement>(null)
  const [isLong, setIsLong] = useState(false)
  const [isOpen, setIsOpen] = useState(startsOpen)
  useLayoutEffect(() => {
    const text = ref.current?.firstElementChild
    if (!(text instanceof HTMLElement)) {
      return
    }
    const measure = (): void => {
      setIsLong(text.offsetHeight > LONG)
    }
    // It gets another height when an image arrives, or when the window does.
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    measure()
    // The keyboard also reaches the links and boxes that are out of sight.
    const showFocused = ({ target }: FocusEvent): void => {
      const end = ref.current?.getBoundingClientRect().bottom ?? 0
      if (target instanceof Element && target.getBoundingClientRect().bottom > end) {
        setIsOpen(true)
      }
    }
    text.addEventListener('focusin', showFocused)
    return () => {
      observer.disconnect()
      text.removeEventListener('focusin', showFocused)
    }
  }, [])
  return (
    <div className="excerpt">
      <div ref={ref} data-folded={(isLong && !isOpen) || undefined}>
        <div>{children}</div>
      </div>
      {isLong && (
        <button
          type="button"
          className="quiet"
          aria-expanded={isOpen}
          onClick={() => {
            // The end of a long text is far from its start, which is what stays.
            if (isOpen && (ref.current?.getBoundingClientRect().top ?? 0) < 0) {
              ref.current?.scrollIntoView({ block: 'start' })
            }
            setIsOpen(!isOpen)
          }}
        >
          {isOpen ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}
