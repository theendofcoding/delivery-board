/** Finds things in the tracker by a text, and adds them one after the other. */
import { useId, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react'
import { tabFor } from './parts.tsx'

/** A longer list is quicker to narrow down than to read. */
const MAX_SHOWN = 8
/** Someone who types does not need an answer to every letter. */
const PAUSE_MS = 200

type Answer<T> = { text: string; found: T[] | 'failed' }

/** How one of them looks in the list. */
export type Option = {
  name: string
  detail?: string | null
  note?: string | null
  /** It is there already, so nobody can add it again. */
  isAdded?: boolean
}

export const Finder = <T extends { id: string }>({
  label,
  name,
  placeholder,
  things,
  suggested,
  suggestedTitle,
  find,
  show,
  countText,
  nobodyText,
  help,
  failedText,
  onAdd,
}: {
  label: string
  name: string
  placeholder: string
  /** What the list has, such as "People". */
  things: string
  /** What to offer before someone types. `null` while that is not known yet. */
  suggested: readonly T[] | 'failed' | null
  suggestedTitle: string
  find: (text: string) => Promise<T[]>
  show: (one: T) => Option
  countText: (count: number) => string
  nobodyText: (text: string) => string
  /** Where to go when nothing matches. */
  help?: readonly { text: string; href: string }[]
  failedText: string
  onAdd: (one: T) => void
}) => {
  const id = useId()
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<Answer<T> | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  /** Nothing, until someone types or uses the arrow keys: Enter must not add a stranger. */
  const [active, setActive] = useState(-1)
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const askedRef = useRef('')
  const pauseRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const asked = text.trim()
  const isAnswered = asked === '' ? suggested !== null : answer?.text === asked
  const found = (asked === '' ? suggested : answer?.found) ?? []
  const all = found === 'failed' || !isAnswered ? [] : found
  const isAdded = (one: T) => show(one).isAdded === true
  // Enter adds the first one, so that has to be one that can still be added.
  const shown = all.toSorted((a, b) => Number(isAdded(a)) - Number(isAdded(b))).slice(0, MAX_SHOWN)

  const search = (typed: string) => {
    setText(typed)
    setIsOpen(true)
    clearTimeout(pauseRef.current)
    const next = typed.trim()
    setActive(next === '' ? -1 : 0)
    askedRef.current = next
    if (next === '') return
    pauseRef.current = setTimeout(() => {
      const keep = (latest: Answer<T>['found']) => {
        // A slow answer to an earlier question would replace the one that counts.
        if (askedRef.current === next) setAnswer({ text: next, found: latest })
      }
      find(next).then(keep, (reason: unknown) => {
        console.error(reason)
        keep('failed')
      })
    }, PAUSE_MS)
  }

  const add = (one: T | undefined) => {
    if (!one || isAdded(one)) return
    search('')
    inputRef.current?.focus()
    // It would cover what was just added.
    setIsOpen(false)
    onAdd(one)
  }

  /** The keyboard can go on to the link in the list. */
  const onLeave = ({ relatedTarget }: FocusEvent) => {
    if (!ref.current?.contains(relatedTarget)) setIsOpen(false)
  }
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    // A search field would empty itself too.
    event.preventDefault()
    inputRef.current?.focus()
    setIsOpen(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    onEscape(event)
    // In some languages, Enter first confirms the word itself.
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (found === 'failed' && asked !== '') {
        setAnswer(null)
        search(text)
      } else if (isOpen) add(shown[active])
      return
    }
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    if (!isOpen) setIsOpen(true)
    else if (shown.length > 0) {
      const next = active === -1 && step === -1 ? shown.length - 1 : active + step
      const place = (next + shown.length) % shown.length
      setActive(place)
      document.getElementById(`${id}-${place}`)?.scrollIntoView({ block: 'nearest' })
    }
  }

  const status = (() => {
    if (!isAnswered) return 'Searching…'
    if (found === 'failed')
      return `${failedText}${asked === '' ? '' : ' Press Enter to try again.'}`
    if (asked === '') return shown.length === 0 ? '' : suggestedTitle
    if (shown.length === 0) return nobodyText(asked)
    return all.length > MAX_SHOWN
      ? `${countText(all.length)} match. Keep typing to see fewer.`
      : `${countText(all.length)} found`
  })()
  const isListed = isOpen && (shown.length > 0 || status !== '')
  const isNobody = isAnswered && found !== 'failed' && asked !== '' && shown.length === 0

  return (
    <div className="finder">
      <label className="field" htmlFor={id}>
        <span>{label}</span>
      </label>
      <div className="find" ref={ref}>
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
          aria-activedescendant={isListed && shown[active] ? `${id}-${active}` : undefined}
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
        <div className="found" hidden={!isListed}>
          <p role="status">{isListed ? status : ''}</p>
          <div id={`${id}-list`} role="listbox" aria-label={things}>
            {isAnswered &&
              shown.map((one, index) => {
                const option = show(one)
                return (
                  <button
                    key={one.id}
                    type="button"
                    tabIndex={-1}
                    id={`${id}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    aria-disabled={option.isAdded === true}
                    onPointerDown={(event) => {
                      // Keeps the focus in the field, for the next one.
                      event.preventDefault()
                    }}
                    onPointerMove={() => {
                      setActive(index)
                    }}
                    onClick={() => {
                      add(one)
                    }}
                  >
                    <b>{option.name}</b>
                    {option.detail != null && <small>{option.detail}</small>}
                    {option.note != null && <small className="note">{option.note}</small>}
                  </button>
                )
              })}
          </div>
          {isNobody &&
            help?.map(({ text: name, href }) => (
              <a
                key={href}
                className="help"
                href={href}
                {...tabFor(href)}
                onBlur={onLeave}
                onKeyDown={onEscape}
                onPointerDown={(event) => {
                  // Without the focus, the list would close before the click.
                  event.preventDefault()
                }}
              >
                {name}
              </a>
            ))}
        </div>
      </div>
    </div>
  )
}
