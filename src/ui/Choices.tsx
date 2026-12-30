/** A list to choose one or more from, such as the people on a board. */
import { type KeyboardEvent, type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { focusSoon } from './route.ts'

type Choice = { id: string; name: string }

export const Choices = ({
  label,
  all,
  choices,
  countText,
  chosen: asked,
  onChoose,
}: {
  label: string
  /** What it means when nothing is chosen, such as "Everyone". */
  all: string
  choices: readonly Choice[]
  /** What the button says instead of the names, when the screen lists them below it. */
  countText?: (count: number) => string
  chosen: readonly string[]
  /** `isMore` when the list was open and something in it had changed already. */
  onChoose: (ids: string[], isMore: boolean) => void
}): ReactElement => {
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const hasChangedRef = useRef(false)
  // The link follows a moment later, and someone who taps fast has chosen the next one by then.
  const [last, setLast] = useState({ asked, chosen: asked })
  const isSame = last.asked.join(',') === asked.join(',')
  if (!isSame) {
    setLast({ asked, chosen: asked })
  }
  const chosen = isSame ? last.chosen : asked
  const names = choices.filter((one) => chosen.includes(one.id)).map(({ name }) => name)

  const [first = all] = names
  const said = countText && names.length > 0 ? countText(names.length) : first

  useEffect(() => {
    if (!isOpen) {
      return
    }
    hasChangedRef.current = false
    const closeOutside = ({ target }: Event): void => {
      const isInside = target instanceof Node && ref.current?.contains(target) === true
      if (!isInside) {
        setIsOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [isOpen])

  const choose = (ids: string[]): void => {
    if (ids.length === 0 && chosen.length === 0) {
      return
    }
    setLast({ asked, chosen: ids })
    onChoose(ids, hasChangedRef.current)
    hasChangedRef.current = true
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isOpen && event.key === 'Escape') {
      event.preventDefault()
      setIsOpen(false)
      buttonRef.current?.focus()
      return
    }
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (step === undefined) {
      return
    }
    event.preventDefault()
    setIsOpen(true)
    // The list may have to open first.
    focusSoon(() => {
      const boxes = [...(ref.current?.querySelectorAll('input') ?? [])]
      const place = boxes.findIndex((box) => box === document.activeElement)
      return boxes[Math.min(Math.max(place + step, 0), boxes.length - 1)] ?? null
    })
  }
  const box = ({ id: key, name }: Choice, isOn: boolean, ids: string[]): ReactElement => (
    <label key={key} className="check">
      <input
        type="checkbox"
        checked={isOn}
        onKeyDown={onKeyDown}
        onChange={() => {
          choose(ids)
        }}
      />
      <span>{name}</span>
    </label>
  )

  return (
    // It can have the focus, or a click on a name would give that to something around it, and close this.
    <div className="field choices" ref={ref} tabIndex={-1}>
      <span id={`${id}-label`}>{label}</span>
      <button
        ref={buttonRef}
        type="button"
        className="choice"
        aria-expanded={isOpen}
        aria-labelledby={`${id}-label ${id}-value`}
        title={names.length > 1 ? names.join(', ') : undefined}
        onKeyDown={onKeyDown}
        onClick={() => {
          setIsOpen(!isOpen)
        }}
      >
        <span id={`${id}-value`}>
          <span>{said}</span>
          {names.length > 1 && !countText && <b>+{names.length - 1}</b>}
        </span>
      </button>
      {isOpen && (
        <div className="found" role="group" aria-labelledby={`${id}-label`}>
          {box({ id: '', name: all }, names.length === 0, [])}
          {choices.map((one) => {
            const isOn = chosen.includes(one.id)
            const others = chosen.filter((other) => other !== one.id)
            return box(one, isOn, isOn ? others : [...others, one.id])
          })}
        </div>
      )}
    </div>
  )
}
