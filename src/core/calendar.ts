/** When people are busy, and when their work is finished. Everything counts in working days. */
import {
  addDays,
  daysOf,
  isWithin,
  isWorkday,
  latest,
  WORKDAYS_PER_WEEK,
  type Day,
  type Span,
} from './day.ts'
import type { Period, PlannedProject, WholePlan } from './model.ts'
import { isAbove } from './planning.ts'
import { isInOneOf, projectLimit, timeOffOf, turnsOf } from './team.ts'

/** A project with a start date, and the days it keeps its people busy. */
export type Commitment = Span & { planned: PlannedProject }

/** The working days that a duration takes. */
export const workdaysIn = (weeks: number, bufferShare: number): number =>
  // Rounded first, because 5 weeks and 20% is not exactly 30 for a computer.
  Math.max(Math.ceil(Number((weeks * WORKDAYS_PER_WEEK * (1 + bufferShare)).toFixed(6))), 1)

/** The day that many working days are over, counting the first one. Some days may not count. */
export const finishOn = (from: Day, workdays: number, isOff: (day: Day) => boolean): Day => {
  let day = from
  let left = workdays
  for (;;) {
    if (isWorkday(day) && !isOff(day)) left -= 1
    if (left <= 0) return day
    day = addDays(day, 1)
  }
}

/** Whether nobody on a project is there on a day. A project without people never stops. */
export const everyoneOff = (
  personIds: readonly string[],
  periods: readonly Period[],
): ((day: Day) => boolean) => {
  const timeOff = personIds.map((personId) => timeOffOf(personId, periods))
  return (day) => timeOff.length > 0 && timeOff.every((spans) => isInOneOf(spans, day))
}

const projectsOn = (day: Day, commitments: readonly Commitment[]): number =>
  commitments.filter((one) => isWithin(day, one)).length

const commitmentsWith = (personId: string, commitments: readonly Commitment[]): Commitment[] =>
  commitments.filter(({ planned }) => planned.plan.personIds.includes(personId))

/** Whether a person is there, and already has as many projects as they can have at once. */
export const fullOn = (
  personId: string,
  period: Period,
  periods: readonly Period[],
  commitments: readonly Commitment[],
): ((day: Day) => boolean) => {
  const limit = projectLimit(period.team, personId)
  const timeOff = timeOffOf(personId, periods)
  const own = commitmentsWith(personId, commitments)
  return (day) => !isInOneOf(timeOff, day) && projectsOn(day, own) >= limit
}

/**
 * Whether nobody on a project works on it on a day: they are off, or support pauses it. A support turn
 * takes the place of one project. When that leaves too few, their lowest projects in the list pause.
 */
export const pausedOn = (
  planned: PlannedProject,
  personIds: readonly string[],
  period: Period,
  periods: readonly Period[],
  commitments: readonly Commitment[],
): ((day: Day) => boolean) => {
  const above = commitments.filter((one) => isAbove(one.planned, planned))
  const people = personIds.map((personId) => ({
    places: projectLimit(period.team, personId) - 1,
    timeOff: timeOffOf(personId, periods),
    turns: turnsOf(personId, periods),
    above: commitmentsWith(personId, above),
  }))
  return (day) =>
    people.length > 0 &&
    people.every(
      (one) =>
        isInOneOf(one.timeOff, day) ||
        (isInOneOf(one.turns, day) && projectsOn(day, one.above) >= one.places),
    )
}

/** What pauses a project depends on the ones above it, so these are the commitments to look in. */
type Around = Pick<WholePlan, 'periods' | 'today'> & { commitments: readonly Commitment[] }

const endIn = (planned: PlannedProject, { periods, commitments }: Around): Day | null => {
  const { plan, period } = planned
  const { startOn, dueOn } = planned.project
  if (dueOn !== null) return dueOn
  if (startOn === null || plan.durationWeeks === null || period === null) return null
  const workdays = workdaysIn(plan.durationWeeks, period.team.bufferShare)
  return finishOn(
    startOn,
    workdays,
    pausedOn(planned, plan.personIds, period, periods, commitments),
  )
}

/** The same as `busyDays`, with the commitments of the projects above it. */
export const busyDaysIn = (planned: PlannedProject, around: Around): Span | null => {
  const { startOn, finishedOn } = planned.project
  if (startOn === null || planned.period === null) return null
  if (finishedOn !== null) return { from: startOn, to: finishedOn }
  const end = endIn(planned, around) ?? planned.period.endOn
  return { from: startOn, to: latest(end, startOn <= around.today ? around.today : startOn) }
}

/** Without an end date, support can move the end, and that depends on the projects above. */
const isOpenEnded = ({ project, plan }: PlannedProject): boolean =>
  project.dueOn === null && project.finishedOn === null && plan.durationWeeks !== null

export const commitmentsOf = ({ projects, periods, today }: WholePlan): Commitment[] => {
  const spans = new Map<PlannedProject, Commitment>()
  const add = (planned: PlannedProject) => {
    const span = busyDaysIn(planned, { periods, today, commitments: [...spans.values()] })
    if (span) spans.set(planned, { planned, ...span })
  }
  for (const one of projects) if (!isOpenEnded(one)) add(one)
  for (const one of projects.filter(isOpenEnded).toSorted((a, b) => (isAbove(a, b) ? -1 : 1)))
    add(one)
  return projects.flatMap((one) => spans.get(one) ?? [])
}

const above = (planned: PlannedProject, whole: WholePlan): Commitment[] =>
  isOpenEnded(planned)
    ? commitmentsOf({ ...whole, projects: whole.projects.filter((one) => isAbove(one, planned)) })
    : []

/**
 * When a project should be finished: its end date, or else the day its duration and the buffer are
 * over, without the days on which nobody works on it.
 */
export const plannedEnd = (planned: PlannedProject, whole: WholePlan): Day | null =>
  endIn(planned, { ...whole, commitments: above(planned, whole) })

/**
 * The days a project keeps its people busy. When nothing says where it ends, it stops with its period,
 * so that it cannot hide a gap in the next one. A project in the backlog is not planned, and keeps
 * nobody busy.
 */
export const busyDays = (planned: PlannedProject, whole: WholePlan): Span | null =>
  busyDaysIn(planned, { ...whole, commitments: above(planned, whole) })

/** Working days of a span on which at least one of these people is there. */
export const workdaysBetween = (span: Span, isOff: (day: Day) => boolean): number =>
  daysOf(span).filter((day) => isWorkday(day) && !isOff(day)).length

/** Working days of a span on which all of these people are off. */
export const daysOff = (
  span: Span,
  personIds: readonly string[],
  periods: readonly Period[],
): number =>
  workdaysBetween(span, () => false) - workdaysBetween(span, everyoneOff(personIds, periods))
