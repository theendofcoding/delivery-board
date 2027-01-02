/** Finds things by a text, in the tracker or in what is here already, and adds them one after the other. */
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { isNormalizedError, noThrow } from '../noThrow.ts'
import { MOST_FOUND } from '../ports.ts'
import { keepNear, placeInSight } from './listPlace.ts'
import { tabFor } from './parts.tsx'
import { elementWithId } from './route.ts'

/** How many it draws at once. The next ones come before someone has scrolled to the end. */
const PAGE = 50
/** In pixels, and about a whole list. */
const NEAR_END = 400
/** In pixels, about one of them. The list leaves room for the others, for its scrollbar. */
const ROW = 62
/** The tracker does not have to answer to every letter. */
const PAUSE_MS = 200

/** How one of them looks in the list. */
export type Option = {
  name: string
  detail?: string | null
  note?: string | null
}

const isNever = (): boolean => false

export const Finder = <T extends { id: string }>({
  label,
  name,
  placeholder,
  things,
  suggested,
  suggestedTitle,
  find,
  findHere,
  show,
  isAdded = isNever,
  countText,
  nobodyText,
  help,
  failedText = '',
  onCancel,
  onAdd,
}: {
  label: string
  name: string
  placeholder: string
  /** What the list has, such as "People". */
  things: string
  /** What to offer before someone types. `null` while that is not known yet. */
  suggested: readonly T[] | 'failed' | null
  /** What those are. Without it, the list says how many there are. */
  suggestedTitle?: string
  show: (one: T) => Option
  /** Whether it is there already, so that nobody can add it again. */
  isAdded?: (one: T) => boolean
  countText: (count: number) => string
  nobodyText: (text: string) => string
  /** Where to go when nothing matches. */
  help?: readonly { text: string; href: string }[]
  /** For a field that someone can close: Escape does it once the list is closed. */
  onCancel?: () => void
  onAdd: (one: T) => void
} & (
  | { find: (text: string) => Promise<T[]>; failedText: string; findHere?: undefined }
  /** For what is here already: the answer comes with every letter, and cannot fail. */
  | { findHere: (text: string) => T[]; find?: undefined; failedText?: undefined }
)): ReactElement => {
  type Answer = { text: string; found: T[] | 'failed' }
  const id = useId()
  const [text, setText] = useState('')
  const [latest, setLatest] = useState<Answer | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  /** Nothing, until someone types, scrolls, or uses the arrow keys: Enter must not add a stranger. */
  const [active, setActive] = useState(-1)
  const [most, setMost] = useState(PAGE)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const sideRef = useRef({ isAbove: false })
  /** The pointer is on it already, and the list must not move below it. */
  const isByKeyRef = useRef(false)
  const askedRef = useRef('')
  const pauseRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const asked = text.trim()
  const answer = findHere && asked !== '' ? { text: asked, found: findHere(asked) } : latest
  const isAnswered = asked === '' ? suggested !== null : answer?.text === asked
  const found = (asked === '' ? suggested : answer?.found) ?? []
  const all = found === 'failed' || !isAnswered ? [] : found
  // Enter adds the first one, so that has to be one that can still be added.
  const sorted = all.toSorted((one, other) => Number(isAdded(one)) - Number(isAdded(other)))
  const shown = sorted.slice(0, most)
  const roomBelow = (sorted.length - shown.length) * ROW

  const ask = async (question: string): Promise<void> => {
    const result = await noThrow(async () => find?.(question) ?? [])
    if (isNormalizedError(result)) {
      console.error(result.cause)
    }
    // A slow answer to an earlier question would replace the one that counts.
    if (askedRef.current === question) {
      setLatest({ text: question, found: isNormalizedError(result) ? 'failed' : result })
    }
  }
  const search = (typed: string): void => {
    setText(typed)
    setIsOpen(true)
    setMost(PAGE)
    isByKeyRef.current = false
    // Enter takes the first one, so that has to be in sight.
    if (listRef.current) {
      listRef.current.scrollTop = 0
    }
    clearTimeout(pauseRef.current)
    const next = typed.trim()
    setActive(next === '' ? -1 : 0)
    askedRef.current = next
    if (next === '' || !find) {
      return
    }
    pauseRef.current = setTimeout(() => void ask(next), PAUSE_MS)
  }

  const add = (one: T | undefined): void => {
    if (!one || isAdded(one)) {
      return
    }
    search('')
    inputRef.current?.focus()
    // It would cover what was just added.
    setIsOpen(false)
    onAdd(one)
  }

  const close = (): void => {
    setIsOpen(false)
    setMost(PAGE)
    // The list can have others when it opens again.
    setActive(asked === '' ? -1 : 0)
  }

  /** The keyboard can go on to the link in the list. */
  const onLeave = ({ relatedTarget }: FocusEvent): void => {
    if (ref.current?.contains(relatedTarget) !== true) {
      close()
    }
  }
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return
    }
    // A search field would empty itself too.
    event.preventDefault()
    inputRef.current?.focus()
    close()
    if (!isListed) {
      onCancel?.()
    }
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    onEscape(event)
    const inSight =
      isListed && ['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key) && listRef.current
        ? placeInSight(listRef.current, active)
        : null
    if (inSight !== null) {
      event.preventDefault()
      setActive(inSight)
      return
    }
    // In some languages, Enter first confirms the word itself.
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (found === 'failed' && asked !== '') {
        setLatest(null)
        search(text)
      } else if (isOpen) {
        add(shown[active])
      }
      return
    }
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (step === undefined) {
      return
    }
    event.preventDefault()
    if (!isOpen) {
      setIsOpen(true)
    } else if (shown.length > 0) {
      const next = active === -1 && step === -1 ? sorted.length - 1 : active + step
      const place = (next + sorted.length) % sorted.length
      isByKeyRef.current = true
      setActive(place)
      setMost(Math.max(most, place + PAGE))
    }
  }

  const status = (() => {
    if (!isAnswered) {
      return 'Searching…'
    }
    if (found === 'failed') {
      return `${failedText}${asked === '' ? '' : ' Press Enter to try again.'}`
    }
    if (asked === '') {
      return shown.length === 0 ? '' : (suggestedTitle ?? countText(all.length))
    }
    if (shown.length === 0) {
      return nobodyText(asked)
    }
    return find && all.length >= MOST_FOUND
      ? `${countText(all.length)} or more. Keep typing to see fewer.`
      : `${countText(all.length)} found`
  })()
  const isListed = isOpen && (shown.length > 0 || status !== '')
  const hasActive = isListed && active >= 0 && active < shown.length
  useLayoutEffect(() => {
    const list = listRef.current
    if (!isListed || !list) {
      return
    }
    sideRef.current.isAbove = false
    // Above everything, because a dialog would cut it off.
    list.showPopover()
    // A browser remembers how far someone scrolled it before.
    list.scrollTop = 0
    return () => {
      list.hidePopover()
    }
  }, [isListed])
  useLayoutEffect(() => {
    if (!isByKeyRef.current) {
      return
    }

    isByKeyRef.current = false
    elementWithId(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [id, active])
  // The list is never higher than these.
  const firstIds = shown
    .slice(0, 10)
    .map((one) => one.id)
    .join(' ')
  useLayoutEffect(() => {
    const [list, input] = [listRef.current, inputRef.current]
    return isListed && list && input
      ? keepNear(list, () => input.getBoundingClientRect(), sideRef.current)
      : undefined
    // Other lines, or another text above them, can have another height.
  }, [isListed, firstIds, status])
  const isNobody = isAnswered && found !== 'failed' && asked !== '' && shown.length === 0

  return (
    <div className="finder">
      <label className="field" htmlFor={id}>
        <span>{label}</span>
      </label>
      <div ref={ref}>
        <input
          ref={inputRef}
          id={id}
          name={name}
          type="search"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={text}
          aria-expanded={isListed}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={hasActive ? `${id}-${active}` : undefined}
          onChange={(event) => {
            search(event.target.value)
          }}
          onFocus={() => {
            setIsOpen(true)
          }}
          onClick={() => {
            setIsOpen(true)
          }}
          onBlur={onLeave}
          onKeyDown={onKeyDown}
        />
        <div
          ref={listRef}
          popover="manual"
          className="found"
          hidden={!isListed}
          role="presentation"
          tabIndex={-1}
          onMouseDown={(event) => {
            // Keeps the focus in the field, also for the scrollbar.
            event.preventDefault()
          }}
          onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
            const left = scrollHeight - roomBelow - scrollTop - clientHeight
            if (roomBelow > 0 && left < NEAR_END) {
              // Someone who drags the scrollbar can be far below what is there.
              setMost(shown.length + PAGE + Math.ceil(Math.max(0, -left) / ROW))
            }
          }}
        >
          <p role="status">{isListed ? status : ''}</p>
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={things}
            style={{ paddingBottom: roomBelow }}
          >
            {isAnswered &&
              shown.map((one, index) => {
                const { name: title, detail = null, note = null } = show(one)
                return (
                  <button
                    key={one.id}
                    type="button"
                    tabIndex={-1}
                    id={`${id}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    aria-setsize={sorted.length}
                    aria-posinset={index + 1}
                    aria-disabled={isAdded(one)}
                    onPointerMove={() => {
                      setActive(index)
                    }}
                    onClick={() => {
                      add(one)
                    }}
                  >
                    <b>{title}</b>
                    {detail !== null && <small>{detail}</small>}
                    {note !== null && <small className="note">{note}</small>}
                  </button>
                )
              })}
          </div>
          {isNobody &&
            help?.map(({ text: title, href }) => (
              <a
                key={href}
                className="help"
                href={href}
                {...tabFor(href)}
                onBlur={onLeave}
                onKeyDown={onEscape}
              >
                {title}
              </a>
            ))}
        </div>
      </div>
    </div>
  )
}
