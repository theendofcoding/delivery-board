/** Moving the bars of the timeline: with a mouse or a pen, or with the arrow keys. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { busyDays } from '../core/calendar.ts'
import { daysBetween, formatDay, type Span } from '../core/day.ts'
import type { Period, PlannedProject, WholePlan } from '../core/model.ts'
import { type Move, type Moved, moveProject } from '../core/moving.ts'
import { choiceOf, isSameChoice, withChoice } from '../core/schedule.ts'
import { isUndo, listOf, planText, startedText } from './parts.tsx'
import { saveChoice, sideEffects } from './planChanges.ts'
import { elementWithId } from './route.ts'
import type { Workspace } from './useWorkspace.ts'

/** The row that a bar is in: a person, nobody yet, or `undefined` when rows are not people. */
export type Row = string | null | undefined

/** How far a bar was moved from where it is saved: all of it, each end, and between people. */
type Steps = Pick<Move, 'person'> & Record<Move['part'], number>

const NO_STEPS: Steps = { bar: 0, start: 0, end: 0 }

/** A move that is not saved yet. */
export type Draft = Moved & {
  projectId: string
  steps: Steps
  fromRow: Row
  toRow: Row
  /** The project as it would be. */
  planned: PlannedProject
  shown: Span
  isKeyboard: boolean
  isSaving: boolean
}

type BarHandlers = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onPointerUp: () => void
  onPointerCancel: () => void
  onClick: (event: { preventDefault: () => void }) => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
  onBlur: () => void
}

export type BarDrag = {
  draft: Draft | null
  /** What makes a bar movable. `shown` is the span it covers, also when the project has no dates yet. */
  handlersFor: (planned: PlannedProject, shown: Span, row: Row) => BarHandlers
}

/** Less than this is a click with an unsteady hand. */
const MIN_PIXELS = 4
/** On the way to another row, a smaller sideways move than this does not change the dates. */
const SIDEWAYS_PIXELS = 40
/** This close to the top or the bottom of the window, the page scrolls along. */
const SCROLL_ZONE = 48
/** Over a weekend, a step of one day can take three. */
const LONGEST_STEP = 4

/** The project with a draft applied to it. */
const withMoved = (planned: PlannedProject, { to, suggested }: Moved): PlannedProject => {
  const next = withChoice(planned, to)
  return { ...next, plan: { ...next.plan, suggested } }
}

export const barId = (row: Row, projectId: string): string => `bar ${row ?? 'none'} ${projectId}`

/** `rows` are the people of the rows, from top to bottom, for the up and down keys. */
export const useBarDrag = (
  workspace: Workspace,
  period: Period,
  rows: readonly Row[] = [],
): BarDrag => {
  type Grab = {
    projectId: string
    row: Row
    part: Move['part']
    x: number
    daysPerPixel: number
    /** From the end that is held to the edge of the timeline, when that end is beyond it. */
    hiddenDays: number
    hasMoved: boolean
  }
  const { projects, periods, today, nameOf, run } = workspace
  const [draft, setDraft] = useState<Draft | null>(null)
  const grabRef = useRef<Grab | null>(null)
  const wasDraggedRef = useRef(false)
  const whole: WholePlan = { projects, periods, today }

  const cancel = (): void => {
    grabRef.current = null
    setDraft(null)
  }

  const isMovable = draft !== null && !draft.isSaving
  useEffect(() => {
    if (!isMovable) {
      return
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return
      }
      grabRef.current = null
      setDraft(null)
    }
    globalThis.addEventListener('keydown', onKey)
    return () => {
      globalThis.removeEventListener('keydown', onKey)
    }
  }, [isMovable])

  const draftFor = (
    planned: PlannedProject,
    shown: Span,
    steps: Steps,
    { row, isKeyboard }: { row: Row; isKeyboard: boolean },
  ): Draft => {
    const { person } = steps
    const spanOf = (now: Moved): Span => {
      const { startOn, dueOn } = now.to
      const from = startOn ?? shown.from
      // An overdue project is shown up to today, so its end stays there until it gets another one.
      const isEndSame = dueOn !== null && dueOn === planned.project.dueOn
      // Without an end date, the end follows from the duration.
      const to = isEndSame
        ? shown.to
        : (dueOn ?? busyDays(withMoved(planned, now), whole)?.to ?? shown.to)
      return { from, to }
    }
    const bar: Move = { part: 'bar', days: steps.bar, ...(person && { person }) }
    let moved = moveProject(planned, shown, bar, whole)
    for (const part of ['start', 'end'] as const) {
      const days = steps[part]
      if (days !== 0) {
        moved = moveProject(withMoved(planned, moved), spanOf(moved), { part, days }, whole)
      }
    }
    return {
      ...moved,
      projectId: planned.project.id,
      steps,
      fromRow: row,
      toRow: person ? person.to : row,
      planned: withMoved(planned, moved),
      shown: spanOf(moved),
      isKeyboard,
      isSaving: false,
    }
  }

  const commit = async (
    planned: PlannedProject,
    next: Draft,
    shouldKeepFocus = false,
  ): Promise<void> => {
    const { project } = planned
    const { suggested, firmOn } = planned.plan
    const from = choiceOf(planned)
    const { to } = next
    if (isSameChoice(from, to)) {
      // Leaving this bar can be the start of dragging another one.
      setDraft(null)
      return
    }
    const people =
      to.personIds.length === 0 ? 'nobody' : listOf(to.personIds.map((id) => nameOf(id)))
    const isSamePeople = from.personIds.join(',') === to.personIds.join(',')
    const parts = [planText(to, today), isSamePeople ? '' : `with ${people}`].filter(
      (one) => one !== '',
    )
    const before =
      from.dueOn !== null && to.dueOn !== from.dueOn
        ? ` Its ${firmOn === null ? '' : 'firm '}end was ${formatDay(from.dueOn, today)}.`
        : ''
    const tooMany = sideEffects(withMoved(planned, next), workspace)
    const started = startedText(from.startOn, to.startOn, today)
    const isTooLate = to.dueOn !== null && to.dueOn !== from.dueOn && to.dueOn > period.endOn
    // The bar stays where it was dropped until the save is done.
    const saving = { ...next, isSaving: true }
    setDraft(saving)
    await run(async () => saveChoice(workspace, planned, { from, to, suggested: next.suggested }), {
      notice: {
        text: `“${project.title}” is now ${parts.join(', ')}.${started === '' ? '' : ` It ${started}.`}${before}${isTooLate ? ` It ends after ${period.name}.` : ''}${tooMany}`,
        undo: async () =>
          run(async () => saveChoice(workspace, planned, { from: to, to: from, suggested })),
      },
    })
    // Someone can already be moving another one.
    setDraft((now) => (now === saving ? null : now))
    if (shouldKeepFocus) {
      // The bar can be in another row now, where it is a new element.
      setTimeout(() => elementWithId(barId(next.toRow, project.id))?.focus())
    }
  }

  const rowAt = ({ clientX, clientY }: PointerEvent, row: Row): Row => {
    if (row === undefined) {
      return undefined
    }
    // The last message goes away with the first move. Until then, it can cover the row.
    const found = document
      .elementsFromPoint(clientX, clientY)
      .map((one) => one.closest<HTMLElement>('[data-row]')?.dataset.row)
      .find((one) => one !== undefined)
    if (found === undefined) {
      return row
    }
    return found === '' ? null : found
  }

  const handlersFor: BarDrag['handlersFor'] = (planned, shown, row) => {
    const { id } = planned.project
    const own = draft?.projectId === id && draft.fromRow === row ? draft : null

    const grab = (event: PointerEvent<HTMLElement>, part: Move['part']): void => {
      wasDraggedRef.current = false
      // A finger scrolls the page. On a phone, the page of the project has the dates.
      if (event.pointerType === 'touch' || event.button !== 0 || draft?.isSaving === true) {
        return
      }
      const track = event.currentTarget.closest('.track')
      if (!track) {
        return
      }
      const days = daysBetween(period.startOn, period.endOn) + 1
      event.currentTarget.setPointerCapture(event.pointerId)
      const daysPerPixel = days / track.getBoundingClientRect().width
      const hiddenDays = {
        bar: 0,
        start: Math.max(daysBetween(shown.from, period.startOn), 0),
        end: Math.min(daysBetween(shown.to, period.endOn), 0),
      }[part]
      grabRef.current = {
        projectId: id,
        row,
        part,
        x: event.clientX,
        daysPerPixel,
        hiddenDays,
        hasMoved: false,
      }
    }

    const step = (event: KeyboardEvent<HTMLElement>): void => {
      if (own?.isKeyboard === true && !own.isSaving && isUndo(event)) {
        // It takes back this move, not the one saved before it.
        event.preventDefault()
        event.stopPropagation()
        cancel()
        return
      }
      if (event.ctrlKey || event.metaKey || draft?.isSaving === true) {
        return
      }
      if (own && event.key === 'Enter') {
        event.preventDefault()
        void commit(planned, own, true)
        return
      }
      const now = own?.steps ?? NO_STEPS
      const nowRow = own ? own.toRow : row
      // Always from where it is saved, so that the keys end up where a mouse does.
      const next = (steps: Partial<Steps>): Draft =>
        draftFor(planned, shown, { ...now, ...steps }, { row, isKeyboard: true })
      const side = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
      if (side !== undefined) {
        event.preventDefault()
        const part = event.shiftKey ? 'end' : event.altKey ? 'start' : 'bar'
        const before = own?.to ?? choiceOf(planned)
        const tries = Array.from({ length: LONGEST_STEP }, (_, index) =>
          next({ [part]: now[part] + (index + 1) * side }),
        )
        setDraft(tries.find(({ to }) => !isSameChoice(to, before)) ?? next({}))
        return
      }
      const updown = { ArrowUp: -1, ArrowDown: 1 }[event.key]
      if (updown === undefined || nowRow === undefined) {
        return
      }
      event.preventDefault()
      const to = rows[rows.indexOf(nowRow) + updown]
      if (to !== undefined) {
        setDraft(next({ person: { from: row ?? null, to } }))
      }
    }

    return {
      onPointerDown: (event) => {
        const edge = event.target instanceof Element ? event.target.closest('.pull') : null
        if (edge) {
          grab(event, edge.classList.contains('start') ? 'start' : 'end')
        } else {
          grab(event, 'bar')
        }
      },
      onPointerMove: (event) => {
        const held = grabRef.current
        if (held?.projectId !== id || held.row !== row) {
          return
        }
        const distance = event.clientX - held.x
        const toRow = held.part === 'bar' ? rowAt(event, row) : row
        if (toRow === row && !held.hasMoved && Math.abs(distance) < MIN_PIXELS) {
          return
        }
        held.hasMoved = true
        if (event.clientY < SCROLL_ZONE) {
          window.scrollBy(0, -SCROLL_ZONE / 4)
        }
        if (event.clientY > window.innerHeight - SCROLL_ZONE) {
          window.scrollBy(0, SCROLL_ZONE / 4)
        }
        wasDraggedRef.current = true
        const isStraight = toRow !== row && Math.abs(distance) < SIDEWAYS_PIXELS
        const moved = isStraight ? 0 : Math.round(distance * held.daysPerPixel)
        // An end beyond the timeline goes to the pointer once it is pulled into view.
        const days = moved * held.hiddenDays > 0 ? held.hiddenDays + moved : moved
        const person =
          row === undefined || toRow === undefined ? {} : { person: { from: row, to: toRow } }
        const steps = { ...NO_STEPS, [held.part]: days, ...person }
        setDraft(draftFor(planned, shown, steps, { row, isKeyboard: false }))
      },
      onPointerUp: () => {
        const isHeld = grabRef.current !== null
        grabRef.current = null
        if (!isHeld || !own || own.isKeyboard) {
          return
        }
        const { bar, start, end } = own.steps
        // Without this, a project without dates would get the ones where its bar waits.
        if (bar === 0 && start === 0 && end === 0 && own.toRow === own.fromRow) {
          cancel()
        } else {
          void commit(planned, own)
        }
      },
      onPointerCancel: cancel,
      onClick: (event) => {
        // Letting go after a drag also counts as a click.
        if (wasDraggedRef.current) {
          event.preventDefault()
        }
        wasDraggedRef.current = false
      },
      onKeyDown: step,
      // Like a field, it saves when someone leaves it.
      onBlur: () => {
        if (own?.isKeyboard === true && !own.isSaving) {
          void commit(planned, own)
        }
      },
    }
  }

  return { draft, handlersFor }
}
