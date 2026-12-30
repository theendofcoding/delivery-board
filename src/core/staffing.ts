/** Whether everyone has a project, nobody has too many, and every project has the time it needs. */
import {
  aroundIn,
  busyDays,
  commitmentsOf,
  daysOff,
  finishOn,
  pausedOn,
  plannedEnd,
  workdaysBetween,
  workdaysIn,
} from './calendar.ts'
import {
  addDays,
  type Day,
  daysBetween,
  daysOf,
  isWithin,
  isWorkday,
  latest,
  type Span,
  WORKDAYS_PER_WEEK,
} from './day.ts'
import {
  currentStatus,
  type Issue,
  type Period,
  type PlannedProject,
  type WholePlan,
} from './model.ts'
import { type Forecast, FORECAST_NEEDS, forecastFinish, progressOn } from './progress.ts'
import { isInOneOf, projectLimit, timeOffOf, turnsOf } from './team.ts'

/** Fewer free days than this is not worth a conversation. */
const MIN_GAP_DAYS = 7

const busySpans = (personId: string, whole: WholePlan): Span[] =>
  commitmentsOf(whole).filter(({ planned }) => planned.plan.personIds.includes(personId))

/**
 * Every stretch, from today to the end of the period, when the person has no project, is not on support,
 * and is not off. In the last days of a period it looks past the end, so that someone who is free
 * today still shows.
 */
export const findGaps = (personId: string, period: Period, whole: WholePlan): Span[] => {
  const { periods, today } = whole
  if (period.endOn < today) {
    return []
  }
  const busy = [
    ...busySpans(personId, whole),
    ...turnsOf(personId, periods),
    ...timeOffOf(personId, periods),
  ]
  const lastDay = latest(period.endOn, addDays(today, MIN_GAP_DAYS - 1))
  const gaps: Span[] = []
  const days = daysOf({ from: latest(today, period.startOn), to: addDays(lastDay, 1) })
  let from: Day | null = null
  for (const day of days) {
    if (day <= lastDay && !isInOneOf(busy, day)) {
      from ??= day
    } else {
      if (from !== null && daysBetween(from, day) >= MIN_GAP_DAYS) {
        gaps.push({ from, to: day > lastDay ? period.endOn : addDays(day, -1) })
      }
      from = null
    }
  }
  return gaps
}

/** The person's projects in this period that nobody has given a start date, so no gap is filled yet. */
export const undatedProjects = (
  personId: string,
  projects: readonly PlannedProject[],
  period: Period,
): number =>
  projects.filter(
    (one) =>
      one.period?.id === period.id &&
      one.project.startOn === null &&
      one.project.finishedOn === null &&
      one.plan.personIds.includes(personId),
  ).length

/** From which day someone has more projects at once than their number. */
export type Overload = { on: Day; projects: number; limit: number }

/** The first day, from today on, with more projects than the person's number. */
export const findOverload = (
  personId: string,
  period: Period,
  whole: WholePlan,
  during?: Span,
): Overload | null => {
  const { from, to } = during ?? { from: period.startOn, to: period.endOn }
  const limit = projectLimit(period.team, personId)
  const spans = busySpans(personId, whole)
  const timeOff = timeOffOf(personId, whole.periods)
  const projectsOn = (day: Day): number => spans.filter((span) => isWithin(day, span)).length
  const on = daysOf({ from: latest(whole.today, from), to }).find(
    (day) => isWorkday(day) && !isInOneOf(timeOff, day) && projectsOn(day) > limit,
  )
  return on === undefined ? null : { on, projects: projectsOn(on), limit }
}

/** The people on a project who have too many at once while it lasts. */
export const overloadsOf = (
  planned: PlannedProject,
  whole: WholePlan,
): (Overload & { personId: string })[] => {
  const { project, plan, period } = planned
  const busy = busyDays(planned, whole)
  if (busy === null || period === null || project.finishedOn !== null) {
    return []
  }
  return plan.personIds.flatMap((personId) => {
    const found = findOverload(personId, period, whole, busy)
    return found ? { personId, ...found } : []
  })
}

/** Whether nobody works on a project on a day: they are off, or support pauses it. */
const idleOn = (planned: PlannedProject, whole: WholePlan): ((day: Day) => boolean) => {
  const { plan, period } = planned
  return period === null ? () => false : pausedOn(planned, plan.personIds, period, aroundIn(whole))
}

/** Working days after today, up to this one, on which nobody works on a project. */
export const idleDays = (
  planned: PlannedProject,
  until: Day,
  whole: WholePlan,
  isIdle = idleOn(planned, whole),
): number => {
  const span = { from: addDays(whole.today, 1), to: until }
  return workdaysBetween(span, () => false) - workdaysBetween(span, isIdle)
}

/** When a project that has started should be finished, at its pace on the days someone works on it. */
export const expectedFinish = (
  startOn: Day,
  planned: PlannedProject,
  whole: WholePlan,
): Forecast => {
  const { today } = whole
  const forecast = forecastFinish(startOn, planned.issues, today)
  if (forecast.kind !== 'range') {
    return forecast
  }
  const isIdle = idleOn(planned, whole)
  const from = addDays(today, 1)
  /** With as many working days as the pace asks for, but not the idle ones. */
  const after = (day: Day): Day =>
    idleDays(planned, day, whole, isIdle) === 0
      ? day
      : finishOn(
          from,
          workdaysBetween({ from, to: day }, () => false),
          isIdle,
        )
  const { earliest, latest: slowest } = forecast
  return {
    kind: 'range',
    earliest: after(earliest),
    latest: slowest === null ? null : after(slowest),
  }
}

/**
 * When a project that has started should be finished if the rest goes as planned: 3 of 4 issues left take
 * three quarters of its duration and buffer or, without a duration, of the time up to its end date. This
 * is for as long as it has no pace of its own. `null` when there is no plan or no issue.
 */
export const finishAsPlanned = (planned: PlannedProject, whole: WholePlan): Day | null => {
  const { project, plan, period, issues } = planned
  const { startOn, dueOn } = project
  const { done, total } = progressOn(issues, whole.today)
  if (startOn === null || period === null || total === 0) {
    return null
  }
  const isIdle = idleOn(planned, whole)
  const fromDates = dueOn === null ? 0 : workdaysBetween({ from: startOn, to: dueOn }, isIdle)
  const workdays =
    plan.durationWeeks === null
      ? fromDates
      : workdaysIn(plan.durationWeeks, period.team.bufferShare)
  if (workdays === 0) {
    return null
  }
  const left = Math.ceil((workdays * (total - done)) / total)
  return finishOn(whole.today, left, isIdle)
}

export type Finish = Extract<Forecast, { kind: 'range' }>

/** When a project with work left should be finished: at its own pace or, before it has one, as planned. */
export const finishOf = (planned: PlannedProject, whole: WholePlan): Finish | null => {
  const { project, issues } = planned
  const { startOn, finishedOn } = project
  const isActive = startOn !== null && startOn <= whole.today && finishedOn === null
  if (!isActive || issues.every((issue) => currentStatus(issue) === 'done')) {
    return null
  }
  const forecast = expectedFinish(startOn, planned, whole)
  if (forecast.kind === 'range') {
    return forecast
  }
  const day = forecast.kind === 'too-early' ? finishAsPlanned(planned, whole) : null
  return day === null ? null : { kind: 'range', earliest: day, latest: day }
}

export const isSameFinish = (one: Finish, other: Finish): boolean =>
  one.earliest === other.earliest && one.latest === other.latest

/**
 * How many open issues were added in the last 14 days, and when the project would be finished without
 * them, or `null` when they make no difference or nothing else is left. Those of its first two days are what it started with.
 */
export const addedLately = (
  planned: PlannedProject,
  whole: WholePlan,
): { issues: number; without: Finish } | null => {
  const { startOn } = planned.project
  const now = finishOf(planned, whole)
  if (startOn === null || now === null) {
    return null
  }
  const before = latest(addDays(startOn, 1), addDays(whole.today, -FORECAST_NEEDS.days))
  const isNew = (issue: Issue): boolean =>
    issue.createdOn > before && currentStatus(issue) !== 'done'
  const others = planned.issues.filter((issue) => !isNew(issue))
  const without = finishOf({ ...planned, issues: others }, whole)
  return without === null || isSameFinish(without, now)
    ? null
    : { issues: planned.issues.length - others.length, without }
}

/** `expected` is `null` when its end has passed. */
export type Overrun = { planned: PlannedProject; end: Day; expected: Day | null }

/** A project that goes on for longer than the plan says, so its people look free too early. */
export const overrunOf = (planned: PlannedProject, whole: WholePlan): Overrun | null => {
  const { today } = whole
  const { startOn, finishedOn } = planned.project
  const end = plannedEnd(planned, whole)
  if (end === null || finishedOn !== null) {
    return null
  }
  if (end < today) {
    return { planned, end, expected: null }
  }
  if (startOn === null || startOn > today) {
    return null
  }
  const forecast = expectedFinish(startOn, planned, whole)
  return forecast.kind === 'range' && forecast.earliest > end
    ? { planned, end, expected: forecast.earliest }
    : null
}

/** Until when a project takes time: its end, or its earliest expected finish when that is later. */
export const busyUntil = (planned: PlannedProject, whole: WholePlan): Day | null => {
  const { startOn } = planned.project
  const end = plannedEnd(planned, whole)
  if (startOn === null || startOn > whole.today) {
    return end
  }
  const forecast = expectedFinish(startOn, planned, whole)
  return forecast.kind === 'range' ? latest(forecast.earliest, end ?? '') : end
}

/**
 * When someone has as many projects as they can have at once, in the time that is left for this one.
 * Support takes the place of one. Time off, or a few days in between, do not make room.
 */
export const fullDuring = (
  personId: string,
  planned: PlannedProject,
  whole: WholePlan,
): (Span & { isWithSupport: boolean })[] => {
  const { project, period } = planned
  if (period === null) {
    return []
  }
  const others = whole.projects.filter((one) => one.project.id !== project.id)
  const busy = busySpans(personId, { ...whole, projects: others })
  const limit = projectLimit(period.team, personId)
  const turns = turnsOf(personId, whole.periods)
  const first = latest(whole.today, project.startOn ?? period.startOn)
  const last = latest(first, busyUntil(planned, whole) ?? period.endOn)
  const spans: (Span & { isWithSupport: boolean })[] = []
  const isGoingOn = (day: Day): boolean => {
    const { to } = spans.at(-1) ?? {}
    return to !== undefined && daysBetween(to, day) <= MIN_GAP_DAYS
  }
  for (let day = first; day <= last || isGoingOn(day); day = addDays(day, 1)) {
    const projectsOn = busy.filter((span) => isWithin(day, span)).length
    if (projectsOn + (isInOneOf(turns, day) ? 1 : 0) < limit) {
      continue
    }
    const isWithSupport = projectsOn < limit
    const open = spans.at(-1)
    if (open && isGoingOn(day)) {
      open.to = day
      open.isWithSupport ||= isWithSupport
    } else {
      spans.push({ from: day, to: day, isWithSupport })
    }
  }
  return spans
}

/** Durations are rough, so a smaller difference than this means nothing. */
const MIN_SHORT_WEEKS = 0.5

/** In weeks, without the buffer. */
export type Shortage = {
  needs: number
  has: number
  /** What takes some of it. */
  isOff: boolean
  isOnSupport: boolean
}

/** What is missing when a project's dates leave less than its duration, or `null` with enough. */
export const shortageOf = (planned: PlannedProject, whole: WholePlan): Shortage | null => {
  const { project, plan, period } = planned
  const { startOn, dueOn, finishedOn } = project
  const needs = plan.durationWeeks
  if (
    startOn === null ||
    dueOn === null ||
    needs === null ||
    finishedOn !== null ||
    period === null ||
    dueOn < whole.today
  ) {
    return null
  }
  const isPaused = idleOn(planned, whole)
  const span = { from: startOn, to: dueOn }
  const workdays = workdaysBetween(span, isPaused)
  // Rounded as on screen, so that half a week is half a week.
  const has = Math.round((workdays / WORKDAYS_PER_WEEK) * 10) / 10
  if (Math.round((needs - has) * 10) / 10 < MIN_SHORT_WEEKS) {
    return null
  }
  const off = daysOff(span, plan.personIds, whole.periods)
  const paused = workdaysBetween(span, () => false) - workdays
  return { needs, has, isOff: off > 0, isOnSupport: paused > off }
}

/** The day that a project had this many working days, or `null` without a start or a period. */
const endAfter = (planned: PlannedProject, whole: WholePlan, workdays: number): Day | null => {
  const { project, period } = planned
  if (period === null || project.startOn === null) {
    return null
  }
  const isPaused = idleOn(planned, whole)
  return finishOn(project.startOn, workdays, isPaused)
}

/**
 * The end date that a project's start, duration, and buffer ask for, or `null` when it has that one, or
 * another date is firm. An end that is already over, or that its pace cannot reach, helps nobody.
 * Neither does an earlier one that its slower pace misses.
 */
export const endToOffer = (planned: PlannedProject, whole: WholePlan): Day | null => {
  const { project, plan, period } = planned
  const { dueOn } = project
  if (period === null || plan.durationWeeks === null) {
    return null
  }
  const end = endAfter(planned, whole, workdaysIn(plan.durationWeeks, period.team.bufferShare))
  if (end === null || end < whole.today || project.finishedOn !== null || plan.firmOn !== null) {
    return null
  }
  if (project.startOn !== null && project.startOn <= whole.today) {
    const forecast = expectedFinish(project.startOn, planned, whole)
    const isEarlier = dueOn !== null && end < dueOn
    if (forecast.kind === 'range') {
      const finish = isEarlier ? forecast.latest : forecast.earliest
      if (finish === null || finish > end) {
        return null
      }
    }
  }
  if (dueOn === null) {
    return end
  }
  const between =
    end < dueOn ? { from: addDays(end, 1), to: dueOn } : { from: addDays(dueOn, 1), to: end }
  return daysOf(between).some((day) => isWorkday(day)) ? end : null
}

/**
 * The end date that a project without one gets from its start, duration, and buffer. Also when its pace
 * needs longer: the expected finish next to it says so. `null` when something is missing, or when that
 * day is over.
 */
export const endToFill = (planned: PlannedProject, whole: WholePlan): Day | null => {
  const { dueOn, finishedOn } = planned.project
  if (dueOn !== null || finishedOn !== null) {
    return null
  }
  const end = plannedEnd(planned, whole)
  return end !== null && end >= whole.today ? end : null
}

/** The first working day of the buffer, or `null` when there is none or nobody knows. */
export const bufferStartsOn = (planned: PlannedProject, whole: WholePlan): Day | null => {
  const { project, plan, period } = planned
  if (period === null || plan.durationWeeks === null) {
    return null
  }
  const workdays = workdaysIn(plan.durationWeeks, 0)
  let left = workdaysIn(plan.durationWeeks, period.team.bufferShare) - workdays
  const start = left > 0 ? endAfter(planned, whole, workdays + 1) : null
  if (start === null || project.dueOn === null) {
    return start
  }
  // With more time than it needs, only the last part is the buffer. The rest is not slack.
  const isPaused = idleOn(planned, whole)
  let day = addDays(project.dueOn, 1)
  while (left > 0 && day > start) {
    day = addDays(day, -1)
    if (isWorkday(day) && !isPaused(day)) {
      left -= 1
    }
  }
  return latest(start, day)
}

/** The team's projects from other periods that are still going on in this one, but are planned there. */
export const runningInto = (period: Period, whole: WholePlan): PlannedProject[] =>
  whole.projects.filter((one) => {
    if (
      one.project.finishedOn !== null ||
      one.period === null ||
      one.period.id === period.id ||
      one.period.teamId !== period.teamId ||
      one.plan.leftPeriodIds.includes(period.id) ||
      // The ones that outlived their period have a list of their own.
      one.period.endOn < whole.today
    ) {
      return false
    }
    const busy = busyDays(one, whole)
    return busy !== null && busy.from <= period.endOn && busy.to >= period.startOn
  })

/** Only while its period lasts. After that, the project has to move to another one anyway. */
export const isDueAfterPeriod = ({ project, period }: PlannedProject, today: Day): boolean =>
  project.finishedOn === null &&
  project.dueOn !== null &&
  period !== null &&
  period.endOn >= today &&
  project.dueOn > period.endOn
