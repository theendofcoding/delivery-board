/** What happens to a project when someone moves its bar on the timeline. SPEC.md has the rules. */
import { aroundIn, finishOn, pausedOn, workdaysBetween, workdaysIn } from './calendar.ts'
import { addDays, type Day, earliest, isWorkday, latest, type Span } from './day.ts'
import type { PlannedProject, Suggested, WholePlan } from './model.ts'
import { type Choice, choiceOf, setByPerson, withChoice } from './schedule.ts'
import { dayAfter, lastToEnd } from './waiting.ts'

/** Dragging the bar, or only one of its ends, by this many days. Then who gives it to whom. */
export type Move = {
  part: 'bar' | 'start' | 'end'
  days: number
  /** `null` is the row for projects that nobody is on yet. */
  person?: { from: string | null; to: string | null }
}

export type Moved = { to: Choice; suggested: Suggested }

/** For counting every working day, also when someone is away. */
const isNeverOff = (): boolean => false

/** The first working day from this one on, or going back. */
const nearestWorkday = (day: Day, step: 1 | -1): Day =>
  isWorkday(day) ? day : nearestWorkday(addDays(day, step), step)

/** The start that leaves this many working days until the end. */
const startFor = (end: Day, workdays: number): Day => {
  let day = nearestWorkday(end, -1)
  for (let left = workdays; left > 1; left -= 1) {
    day = nearestWorkday(addDays(day, -1), -1)
  }
  return day
}

/** When it is finished, with its duration and buffer, for these people. */
const endFor = (planned: PlannedProject, startOn: Day, whole: WholePlan): Day | null => {
  const { plan, period } = planned
  if (period === null || plan.durationWeeks === null) {
    return null
  }
  const workdays = workdaysIn(plan.durationWeeks, period.team.bufferShare)
  const isOff = pausedOn(planned, plan.personIds, period, aroundIn(whole))
  return finishOn(startOn, workdays, isOff)
}

/**
 * Where a project without a start is shown, for someone to drag it into place: right before the end
 * that is set, but inside its period, or else on the first day that is left after today, like a
 * suggested schedule: after those it waits for, if they end in time. `null` when nobody said how long
 * it takes.
 */
export const placeToDragFrom = (planned: PlannedProject, whole: WholePlan): Span | null => {
  const { project, plan, period } = planned
  if (
    period === null ||
    project.startOn !== null ||
    project.finishedOn !== null ||
    plan.durationWeeks === null
  ) {
    return null
  }
  const soonest = nearestWorkday(latest(addDays(whole.today, 1), period.startOn), 1)
  if (soonest > period.endOn) {
    return null
  }
  const end = lastToEnd(planned, whole)?.end ?? null
  const ready = end === null ? soonest : latest(soonest, dayAfter(end))
  const first = ready > earliest(period.endOn, project.dueOn ?? period.endOn) ? soonest : ready
  if (project.dueOn === null) {
    return { from: first, to: endFor(planned, first, whole) ?? first }
  }
  if (project.dueOn < first) {
    return null
  }
  const workdays = workdaysIn(plan.durationWeeks, period.team.bufferShare)
  const start = earliest(startFor(project.dueOn, workdays), nearestWorkday(period.endOn, -1))
  return { from: latest(first, start), to: project.dueOn }
}

const peopleAfter = (personIds: readonly string[], person: Move['person']): string[] => {
  if (!person || person.from === person.to) {
    return [...personIds]
  }
  const others = personIds.filter((id) => id !== person.from && id !== person.to)
  const place = person.from === null ? others.length : personIds.indexOf(person.from)
  return person.to === null
    ? others
    : [...others.slice(0, place), person.to, ...others.slice(place)]
}

/** The dates and people after a move. `shown` is where the bar was. */
export const moveProject = (
  planned: PlannedProject,
  shown: Span,
  { part, days, person }: Move,
  whole: WholePlan,
): Moved => {
  const from = choiceOf(planned)
  const step = days < 0 ? -1 : 1
  const personIds = peopleAfter(from.personIds, person)
  let { startOn, dueOn } = from
  // An overdue project is shown up to today, because it still keeps people busy.
  const end = dueOn ?? shown.to
  let isEndFromDuration = false

  if (part === 'end') {
    if (days !== 0) {
      dueOn = latest(nearestWorkday(addDays(shown.to, days), step), nearestWorkday(shown.from, 1))
    }
  } else if (part === 'start') {
    if (days !== 0) {
      startOn = earliest(nearestWorkday(addDays(shown.from, days), step), nearestWorkday(end, -1))
    }
  } else if (days !== 0 || startOn === null) {
    startOn = nearestWorkday(addDays(shown.from, days), step)
    // An end that a person has set moves along. Any other follows from the duration.
    const isEndSet = setByPerson(planned).dueOn !== null
    const placed = withChoice(planned, { startOn, dueOn: null, personIds })
    const following = isEndSet ? null : endFor(placed, startOn, whole)
    isEndFromDuration = following !== null
    if (following !== null) {
      dueOn = following
    } else if (dueOn !== null) {
      dueOn = finishOn(
        startOn,
        Math.max(workdaysBetween({ from: shown.from, to: end }, isNeverOff), 1),
        isNeverOff,
      )
    }
  }

  const { suggested } = planned.plan
  const isPersonSame = personIds.join(',') === from.personIds.join(',')
  const keep = (field: 'startOn' | 'dueOn', now: Day | null): Day | null =>
    now === from[field] ? (suggested?.[field] ?? null) : null
  return {
    to: { startOn, dueOn, personIds },
    suggested: {
      startOn: keep('startOn', startOn),
      dueOn: isEndFromDuration ? dueOn : keep('dueOn', dueOn),
      personId: isPersonSame ? (suggested?.personId ?? null) : null,
    },
  }
}

/** How many working days later it is, or earlier when negative. */
export const workdaysMoved = (before: Day, after: Day): number =>
  after >= before
    ? workdaysBetween({ from: addDays(before, 1), to: after }, isNeverOff)
    : -workdaysBetween({ from: addDays(after, 1), to: before }, isNeverOff)
