/**
 * "Suggest a schedule": who could do what, and when. SPEC.md has the rule in words. It goes down
 * the list, gives each project the first place with enough room, and changes nothing by itself.
 */
import {
  aroundIn,
  busyDays,
  busyDaysIn,
  type Commitment,
  commitmentsOf,
  daysOff,
  everyoneOff,
  finishOn,
  fullOn,
  pausedOn,
  plannedEnd,
  workdaysBetween,
  workdaysIn,
} from './calendar.ts'
import {
  addDays,
  type Day,
  daysOf,
  earliest,
  isWorkday,
  latest,
  nextWorkday,
  type Span,
  WORKDAYS_PER_WEEK,
} from './day.ts'
import type { Period, PlannedProject, Project, ProjectPlan, Suggested, WholePlan } from './model.ts'
import { byPriority, projectState } from './planning.ts'
import { areAllDone } from './progress.ts'
import { byFirstDifference } from './sorting.ts'
import { overloadsOf, type Overrun, overrunOf, type Shortage, shortageOf } from './staffing.ts'
import {
  type AvoidedTurn,
  isListed,
  type OnTurn,
  suggestTurns,
  turnsOff,
  type TurnSuggestion,
} from './support.ts'
import { timeOffOf, turnsOf } from './team.ts'
import {
  circleWith,
  dayAfter,
  isWaitingFor,
  type LastToEnd,
  lastToEnd,
  type Wait,
  waitProblem,
  waitsFor,
} from './waiting.ts'

/** The parts of a project that a schedule can change. */
export type Choice = Pick<Project, 'startOn' | 'dueOn'> & Pick<ProjectPlan, 'personIds'>

/** Why these people: a person chose them, they own it, or they can finish it first. */
type Who = 'set' | 'owner' | 'first'

export type Placement = Choice & {
  planned: PlannedProject
  /** Which of these the tool chose. */
  suggested: Suggested
  who: Who
  /** Whether it starts on the first day a suggestion can use. */
  isRightAway: boolean
  /** What they finish on the last working day before it starts. */
  after: PlannedProject | null
  /** What it waits for, when these people could start it sooner without that. */
  waits: LastToEnd | null
  /** The one that waits for it, when it gets its place before a more important project because of that. */
  goesFirstFor: PlannedProject | null
  /** Working days in between that do not count: time off, or a support turn. */
  pausedDays: number
  /** How many of those are time off. */
  offDays: number
  /** How much time is missing, without the buffer, when the end date was already set. */
  shortWeeks: number
  /** Working days, buffer included, that a set end date does not leave. */
  missingDays: number
  /** The turns that pause it, when it goes on after the period because of that. */
  support: SupportCause[]
}

/** A support turn that takes time from a project. `isNew` when this schedule puts them there. */
type SupportCause = OnTurn & { isNew: boolean }

export type Unplaced = {
  planned: PlannedProject
  /**
   * `too-long` does not fit in what is left of the period, whoever does it. `waits` has no place after
   * the project it waits for.
   */
  reason: 'no-duration' | 'no-team' | 'no-room' | 'too-long' | 'waits'
  /** What it waits for, when that is the reason, or when there would be room without that. */
  waits: (LastToEnd & { isCircle: boolean }) | null
  who: Who
  /** What a person has set. */
  keeps: Choice
  /** Whether it loses what the tool had suggested before. */
  isChanged: boolean
  /**
   * When the people it was tried with are on support, which takes the place of one project. Only when
   * there would be room without it.
   */
  support: SupportCause[]
  /** When they are off, if there would be room without that. */
  off: { personId: string; span: Span }[]
  /**
   * Projects that the people it was tried with have in that time. None when only their time off is in
   * the way.
   */
  besides: PlannedProject[]
  /** Without which of these there would be room. */
  causes: readonly Cause[]
  /** Whether there would be room before the other projects that this schedule places. */
  hasRoomHigher: boolean
}

type Cause = 'support' | 'off'
const CAUSES: readonly Cause[] = ['support', 'off']

type Pausing = { planned: PlannedProject; spans: Span[] }
type SchedulePausing = Pausing & {
  /** When the pause makes it late: its end, and the earliest day it can finish. */
  late: { end: Day; expected: Day } | null
  /** The turns of its people while it pauses. */
  support: SupportCause[]
}

export type Schedule = {
  turns: TurnSuggestion[]
  /** Who is off during what is left of a turn that already had them. */
  turnsOff: OnTurn[]
  /** Only the projects that would change. */
  placed: Placement[]
  unplaced: Unplaced[]
  /** Started projects without an end date, and the one that their start and duration ask for. */
  ending: { planned: PlannedProject; dueOn: Day }[]
  /** Projects that only people who left the team are on. */
  left: PlannedProject[]
  /** Other projects that stay as they are, because a person has set something. */
  kept: PlannedProject[]
  /** What would still not work out with this schedule, for projects of this period. */
  conflicts: ScheduleConflict[]
  /** Started projects that support pauses, on days when it would not without this schedule. */
  pausing: SchedulePausing[]
  /** Started projects that support takes one person from, on new days, while others go on with them. */
  leaving: (Pausing & { personId: string; support: SupportCause[] })[]
  /**
   * Projects that go on for longer than the plan says, so their people look free too early. `expected`
   * is the earliest finish at their pace, or `null` when the planned end is already over.
   */
  late: Overrun[]
}

export const choiceOf = ({ project, plan }: PlannedProject): Choice => ({
  startOn: project.startOn,
  dueOn: project.dueOn,
  personIds: plan.personIds,
})

/** The dates and people that a person has set. `null` and empty are for the tool to choose. */
export const setByPerson = ({ project, plan }: PlannedProject): Choice => {
  const { suggested, firmOn, personIds } = plan
  const isSuggestedPerson = personIds.length === 1 && personIds[0] === suggested?.personId
  return {
    startOn: project.startOn === suggested?.startOn ? null : project.startOn,
    dueOn: firmOn === null && project.dueOn === suggested?.dueOn ? null : project.dueOn,
    personIds: isSuggestedPerson ? [] : personIds,
  }
}

export const isSameChoice = (one: Choice, other: Choice): boolean =>
  one.startOn === other.startOn &&
  one.dueOn === other.dueOn &&
  one.personIds.join(',') === other.personIds.join(',')

/** Whether a project fits in a whole period, buffer included. */
const isShortEnough = (
  { plan: { durationWeeks } }: PlannedProject,
  { startOn, endOn, team }: Period,
): boolean =>
  workdaysIn(durationWeeks ?? 0, team.bufferShare) <=
  workdaysBetween({ from: startOn, to: endOn }, () => false)

/**
 * A project whose dates leave too little time, or are too early for what it waits for, or that gives
 * someone too many projects at once.
 */
export type Conflict = {
  planned: PlannedProject
  /** `null` when its dates leave enough. */
  shortage: Shortage | null
  overloads: ReturnType<typeof overloadsOf>
  /** Only before it starts. After that, the schedule has no say in it. */
  wait: Wait | null
}
type ScheduleConflict = Conflict & {
  /** The turns of its people, when they are why its dates leave too little. */
  support: SupportCause[]
}

const overloadKey = ({ personId, on }: Conflict['overloads'][number]): string => `${personId} ${on}`

const conflictsIn = (period: Period, whole: WholePlan): Conflict[] => {
  const open = byPriority(whole.projects).filter(
    ({ project, plan }) => plan.periodId === period.id && project.finishedOn === null,
  )
  const isActive = ({ project }: PlannedProject): boolean =>
    projectState(project, whole.today) === 'active'
  const said = new Set<string>()
  // Too many projects on the same day are said once for each person: at the one to move, so the last
  // that is not started.
  return [...open.filter((one) => isActive(one)), ...open.filter((one) => !isActive(one))]
    .toReversed()
    .map((planned) => {
      const overloads = overloadsOf(planned, whole).filter((one) => !said.has(overloadKey(one)))
      for (const one of overloads) {
        said.add(overloadKey(one))
      }
      const wait = isActive(planned) ? null : waitProblem(planned, whole)
      return { planned, shortage: shortageOf(planned, whole), overloads, wait }
    })
    .filter(
      ({ shortage, overloads, wait }) => shortage !== null || overloads.length > 0 || wait !== null,
    )
    .toReversed()
}

/** The project as it would be with other dates and people. */
export const withChoice = (
  planned: PlannedProject,
  { startOn, dueOn, personIds }: Choice,
): PlannedProject => ({
  ...planned,
  project: { ...planned.project, startOn, dueOn },
  plan: { ...planned.plan, personIds },
})

type Dates = Pick<Placement, 'pausedDays' | 'missingDays'> & { startOn: Day; dueOn: Day }

/** What stands still while one project is placed. */
type Around = {
  period: Period
  periods: readonly Period[]
  /** What has its place already, and takes room. */
  commitments: readonly Commitment[]
  /** Every project where it ends up. It decides which one pauses for support. */
  outcome: readonly Commitment[]
  /** The first day that a suggestion can use. */
  firstDay: Day
}

/** From when a project can start: after the last one it waits for, when that has an end. */
const readyOn = (firstDay: Day, last: LastToEnd | null): Day =>
  last === null || last.end === null ? firstDay : latest(firstDay, dayAfter(last.end))

/** The first dates with enough room for these people, or `null`. */
const findDates = (
  planned: PlannedProject,
  set: Choice,
  personIds: readonly string[],
  { period, periods, commitments, outcome, firstDay }: Around,
): Dates | null => {
  const { durationWeeks } = planned.plan
  const workdays =
    durationWeeks === null ? null : workdaysIn(durationWeeks, period.team.bufferShare)
  const isOff = pausedOn(planned, personIds, period, { periods, commitments: outcome })
  const full = personIds.map((personId) => fullOn(personId, period, { periods, commitments }))
  const lastFullDay = (from: Day, to: Day): Day | undefined =>
    daysOf({ from, to }).findLast((day) => isWorkday(day) && full.some((isFull) => isFull(day)))
  const isFree = (from: Day, to: Day): boolean => lastFullDay(from, to) === undefined
  const finish = (from: Day): Day | null =>
    workdays === null ? null : finishOn(from, workdays, isOff)
  const dates = (startOn: Day, dueOn: Day): Dates => {
    const span = { from: startOn, to: dueOn }
    const days = workdaysBetween(span, isOff)
    return {
      startOn,
      dueOn,
      pausedDays: workdaysBetween(span, () => false) - days,
      missingDays: Math.max((workdays ?? 0) - days, 0),
    }
  }

  if (set.startOn !== null) {
    const dueOn = set.dueOn ?? finish(set.startOn)
    if (dueOn === null) {
      return null
    }
    // Both chosen by a person: only the end is missing, and it follows from the duration.
    const isDecided = set.personIds.length > 0
    return isDecided || isFree(set.startOn, dueOn) ? dates(set.startOn, dueOn) : null
  }

  const starts = daysOf({
    from: firstDay,
    to: earliest(set.dueOn ?? period.endOn, period.endOn),
  }).filter((day) => isWorkday(day) && !isOff(day))
  const { dueOn } = set
  if (dueOn !== null) {
    const lastInTime = starts.findLastIndex((day) => (finish(day) ?? dueOn) <= dueOn)
    const startOn = starts.slice(Math.max(lastInTime, 0)).find((day) => isFree(day, dueOn))
    return startOn === undefined ? null : dates(startOn, dueOn)
  }
  let fullUntil: Day = ''
  for (const startOn of starts) {
    // An earlier start would run into the same full day.
    if (startOn <= fullUntil) {
      continue
    }
    const end = finish(startOn)
    // One that is longer than a whole period would never fit, so it may go on in the next.
    if (end === null || (end > period.endOn && isShortEnough(planned, period))) {
      return null
    }
    const fullDay = lastFullDay(startOn, end)
    if (fullDay === undefined) {
      return dates(startOn, end)
    }
    fullUntil = fullDay
  }
  return null
}

/** How far after the period it says when a project would end, so that a near miss shows. */
const WEEKS_AFTER = 6

/**
 * The first dates on which this person has the time for a project without a start, with everything else
 * as it is now, and after what the project waits for. They can end after the period. When its end is
 * set, some of the days can be missing. `null` when there is no room.
 */
export const datesFor = (
  personId: string,
  planned: PlannedProject,
  whole: WholePlan,
): Dates | null => {
  const { period, project } = planned
  if (period === null) {
    return null
  }
  // One that is longer than its whole period may go on after it anyway.
  const longer = isShortEnough(planned, period)
    ? { ...period, endOn: addDays(period.endOn, WEEKS_AFTER * 7) }
    : period
  const others = whole.projects.filter((one) => one.project.id !== project.id)
  const commitments = commitmentsOf({ ...whole, projects: others })
  return findDates(planned, { ...setByPerson(planned), startOn: null }, [personId], {
    period: longer,
    periods: whole.periods,
    commitments,
    outcome: commitments,
    firstDay: readyOn(firstDayFor(period, whole.today), lastToEnd(planned, whole)),
  })
}

/** The stretches of working days on which something is true. Weekends do not split them. */
const spansWhen = (span: Span, isTrue: (day: Day) => boolean): Span[] => {
  const spans: Span[] = []
  let isGoingOn = false
  for (const day of daysOf(span)) {
    if (!isWorkday(day)) {
      continue
    }
    const isOn = isTrue(day)
    const last = spans.at(-1)
    if (isOn && isGoingOn && last) {
      last.to = day
    } else if (isOn) {
      spans.push({ from: day, to: day })
    }
    isGoingOn = isOn
  }
  return spans
}

/** When support pauses a project, from today. */
export const pausesOf = (planned: PlannedProject, whole: WholePlan): Span[] => {
  const { project, plan, period } = planned
  const busy = busyDays(planned, whole)
  if (busy === null || period === null || project.finishedOn !== null) {
    return []
  }
  const isPaused = pausedOn(planned, plan.personIds, period, aroundIn(whole))
  const isOff = everyoneOff(plan.personIds, whole.periods)
  const span = { from: latest(busy.from, whole.today), to: busy.to }
  return spansWhen(span, (day) => isPaused(day) && !isOff(day))
}

/** Whether support takes someone off a project on a day, while someone else goes on with it. */
const leavingOn = (
  personId: string,
  planned: PlannedProject,
  whole: WholePlan,
): ((day: Day) => boolean) => {
  const { period, plan } = planned
  if (period === null || plan.personIds.length < 2) {
    return () => false
  }
  const around = aroundIn(whole)
  const isAlone = pausedOn(planned, [personId], period, around)
  const isPaused = pausedOn(planned, plan.personIds, period, around)
  const isOff = everyoneOff([personId], whole.periods)
  return (day) => isAlone(day) && !isPaused(day) && !isOff(day)
}

/** When support takes someone off a project that others go on with, from today to its end. */
export const leftToOthers = (
  personId: string,
  planned: PlannedProject,
  whole: WholePlan,
  /** Other days, such as those until its expected finish. */
  during?: Span,
): Span[] => {
  const busy = busyDays(planned, whole)
  if (busy === null || planned.project.finishedOn !== null) {
    return []
  }
  const span = during ?? { from: latest(busy.from, whole.today), to: busy.to }
  return spansWhen(span, leavingOn(personId, planned, whole))
}

/** When support pauses a project, and did not before. */
const newPauses = (
  before: WholePlan,
  after: WholePlan,
  outcome: readonly Commitment[],
): Pausing[] => {
  const { today } = before
  const planned = commitmentsOf(before)
  return outcome.flatMap(({ planned: one, from, to }) => {
    if (one.period === null || one.project.finishedOn !== null) {
      return []
    }
    const { personIds } = one.plan
    const wasPaused = pausedOn(one, personIds, one.period, {
      periods: before.periods,
      commitments: planned,
    })
    const isPaused = pausedOn(one, personIds, one.period, {
      periods: after.periods,
      commitments: outcome,
    })
    const spans = spansWhen(
      { from: latest(from, today), to },
      (day) => isPaused(day) && !wasPaused(day),
    )
    return spans.length > 0 ? { planned: one, spans } : []
  })
}

/** Projects that a change pauses for support, on days when they would go on without it. */
export const pausesFrom = (before: WholePlan, after: WholePlan): Pausing[] =>
  newPauses(before, after, commitmentsOf(after))

/** While this differs between two rounds, something still moves. */
const datesIn = (commitments: readonly Commitment[]): (string | string[])[][] =>
  commitments.map(({ planned, from, to }) => [planned.project.id, planned.plan.personIds, from, to])

/** Two or three are enough, except for a rare plan with a date set by hand that never settles. */
const MAX_PASSES = 10

/** The schedule when these people get those turns only if nobody else can. */
const scheduleAvoiding = (
  avoided: readonly AvoidedTurn[],
  period: Period,
  whole: WholePlan,
  maybeBusy: readonly string[],
): Schedule => {
  const { projects, periods, today } = whole
  const inPeriod = byPriority(projects).filter(({ plan }) => plan.periodId === period.id)
  /** A project to place, with what a person has set. */
  type Open = { planned: PlannedProject; set: Choice }
  const open: Open[] = inPeriod
    .filter(({ project }) => projectState(project, today) === 'not-started')
    .map((planned) => ({ planned, set: setByPerson(planned) }))
  const isDecided = ({ set }: Open): boolean =>
    set.startOn !== null && set.dueOn !== null && set.personIds.length > 0
  const isPast = (planned: PlannedProject): boolean => {
    const end = plannedEnd(planned, whole)
    return end !== null && end < today
  }
  const isOnTeam = (id: string): boolean =>
    period.team.members.some(({ personId }) => personId === id)
  const hasLeft = (personIds: readonly string[]): boolean =>
    personIds.length > 0 && personIds.every((id) => !isOnTeam(id))
  const undecided = open.filter(
    (one) => !isDecided(one) && !isPast(one.planned) && !hasLeft(one.set.personIds),
  )

  const settled = projects.filter((one) => undecided.every(({ planned }) => planned !== one))

  const turns = suggestTurns(period, aroundIn({ ...whole, projects: settled }), avoided)
  const filled = turns.map(({ turn }) => turn)
  const withTurns = periods.map((one) =>
    one.id === period.id
      ? {
          ...one,
          turns: [
            ...one.turns.filter((turn) => filled.every(({ from }) => from !== turn.from)),
            ...filled,
          ],
        }
      : one,
  )

  const turnsDuring = (span: Span, personIds: readonly string[]): SupportCause[] =>
    personIds.flatMap((personId) => {
      const before = turnsOf(personId, periods)
      return turnsOf(personId, withTurns)
        .filter(({ from, to }) => to >= span.from && from <= span.to)
        .map((turn) => ({
          personId,
          turn,
          isNew: before.every(({ from }) => from !== turn.from),
        }))
    })

  const firstDay = firstDayFor(period, today)
  const whoFor = ({ planned: { project }, set }: Open): Who => {
    if (set.personIds.length > 0) {
      return 'set'
    }
    return project.ownerId !== null && isOnTeam(project.ownerId) ? 'owner' : 'first'
  }

  const place = (
    placing: Open,
    commitments: readonly Commitment[],
    outcome: readonly Commitment[],
    last: LastToEnd | null,
  ): Omit<Placement, 'goesFirstFor'> | Unplaced['reason'] => {
    const { planned, set } = placing
    const { project, plan } = planned
    if (plan.durationWeeks === null && (set.startOn === null || set.dueOn === null)) {
      return 'no-duration'
    }
    const who = whoFor(placing)
    const candidates = {
      set: [set.personIds],
      owner: project.ownerId === null ? [] : [[project.ownerId]],
      first: period.team.members.map(({ personId }) => [personId]),
    }[who]
    if (candidates.length === 0) {
      return 'no-team'
    }
    if (set.startOn === null && (last?.end === null || circleWith(planned, projects))) {
      return 'waits'
    }
    const ready = readyOn(firstDay, last)
    const projectsOf = (personIds: readonly string[]): Commitment[] =>
      commitments.filter(
        ({ planned: { plan: other } }) =>
          other.periodId === period.id &&
          other.personIds.some((personId) => personIds.includes(personId)),
      )
    /** Also those from an earlier period that are not finished before this one starts. */
    const projectsDuring = (personIds: readonly string[]): number =>
      commitments.filter(
        ({ planned: { plan: other }, from, to }) =>
          other.personIds.some((personId) => personIds.includes(personId)) &&
          (other.periodId === period.id || (from <= period.endOn && to >= firstDay)),
      ).length
    const isOnSupport = ({
      personIds,
      startOn,
      dueOn,
    }: Dates & { personIds: readonly string[] }): boolean =>
      personIds.some((personId) =>
        turnsOf(personId, withTurns).some(({ from, to }) => from <= dueOn && to >= startOn),
      )
    const isSame = (personIds: readonly string[]): boolean =>
      personIds.join(',') === plan.personIds.join(',')
    const isUnsure = (personIds: readonly string[]): boolean =>
      !isSame(personIds) && personIds.some((personId) => maybeBusy.includes(personId))
    const around = { period, periods: withTurns, commitments, outcome, firstDay: ready }
    const [best] = candidates
      .flatMap((personIds) => {
        const dates = findDates(planned, set, personIds, around)
        return dates ? { personIds, ...dates } : []
      })
      .toSorted(
        byFirstDifference(
          (one, other) => one.missingDays - other.missingDays,
          (one, other) => Number(isUnsure(one.personIds)) - Number(isUnsure(other.personIds)),
          (one, other) => one.dueOn.localeCompare(other.dueOn),
          // So that suggesting again later does not swap people for nothing.
          (one, other) => Number(isSame(other.personIds)) - Number(isSame(one.personIds)),
          (one, other) => projectsDuring(one.personIds) - projectsDuring(other.personIds),
          (one, other) => Number(isOnSupport(one)) - Number(isOnSupport(other)),
        ),
      )
    if (!best) {
      // With all their time free. When that is still too late, only the wait is in the way.
      const free = withTurns.map((one) => ({
        ...one,
        turns: [],
        team: { ...one.team, members: one.team.members.map((all) => ({ ...all, timeOff: [] })) },
      }))
      const canStartOn = (day: Day): boolean =>
        candidates.some((one) => {
          const alone = { period, periods: free, commitments: [], outcome: [], firstDay: day }
          return findDates(planned, set, one, alone) !== null
        })
      if (ready > firstDay && canStartOn(firstDay) && !canStartOn(ready)) {
        return 'waits'
      }
      const left = workdaysBetween({ from: firstDay, to: period.endOn }, () => false)
      const isTooLong =
        set.startOn === null &&
        set.dueOn === null &&
        isShortEnough(planned, period) &&
        workdaysIn(plan.durationWeeks ?? 0, period.team.bufferShare) > left
      return isTooLong ? 'too-long' : 'no-room'
    }

    const { startOn, dueOn, personIds, pausedDays, missingDays } = best
    const sooner =
      set.startOn === null && ready > firstDay
        ? findDates(planned, set, personIds, { ...around, firstDay })
        : null
    const weeks = workdaysBetween({ from: startOn, to: dueOn }, () => false) - pausedDays
    const short = (plan.durationWeeks ?? 0) - weeks / WORKDAYS_PER_WEEK
    const offDays = daysOff({ from: startOn, to: dueOn }, personIds, periods)
    const workdays = workdaysIn(plan.durationWeeks ?? 0, period.team.bufferShare)
    const isPushedOut =
      set.dueOn === null &&
      dueOn > period.endOn &&
      finishOn(startOn, workdays, everyoneOff(personIds, periods)) <= period.endOn
    return {
      planned,
      startOn,
      dueOn,
      personIds,
      who,
      suggested: {
        startOn: set.startOn === null ? startOn : null,
        dueOn: set.dueOn === null ? dueOn : null,
        personId: set.personIds.length === 0 ? (personIds[0] ?? null) : null,
      },
      isRightAway: startOn === firstDay,
      after:
        projectsOf(personIds).find(
          ({ to }) => to < startOn && nextWorkday(addDays(to, 1)) === startOn,
        )?.planned ?? null,
      waits: sooner && sooner.startOn < startOn ? last : null,
      pausedDays,
      offDays,
      shortWeeks: Math.max(short, 0),
      missingDays,
      support: isPushedOut ? turnsDuring({ from: startOn, to: period.endOn }, personIds) : [],
    }
  }

  /** What takes the room of those who can do a project, besides their other projects. */
  const causesFor = (
    planned: PlannedProject,
    set: Choice,
    /** Everyone who can do it, alone or together. */
    candidates: readonly (readonly string[])[],
    {
      commitments,
      outcome,
      ready,
    }: { commitments: readonly Commitment[]; outcome: readonly Commitment[]; ready: Day },
  ): readonly Cause[] => {
    const personIds = new Set(candidates.flat())
    const hasRoomWithout = (causes: readonly Cause[]): boolean => {
      const without = withTurns.map((one) => ({
        ...one,
        turns: causes.includes('support')
          ? one.turns.filter((turn) => turn.personIds.every((id) => !personIds.has(id)))
          : one.turns,
        team: {
          ...one.team,
          members: one.team.members.map((member) =>
            causes.includes('off') && personIds.has(member.personId)
              ? { ...member, timeOff: [] }
              : member,
          ),
        },
      }))
      // Without it, the projects that are there already can also end sooner.
      const sooner = commitments.flatMap(({ planned: one }) => {
        const span = busyDaysIn(one, { periods: without, today, commitments: outcome })
        return span ? { planned: one, ...span } : []
      })
      const around = { period, periods: without, commitments: sooner, outcome, firstDay: ready }
      return candidates.some((one) => findDates(planned, set, one, around) !== null)
    }
    const alone = CAUSES.filter((cause) => hasRoomWithout([cause]))
    return alone.length > 0 || !hasRoomWithout(CAUSES) ? alone : CAUSES
  }

  const [FIRM, AFTER_FIRM] = [1, 2]
  const orderOf = ({ planned, set }: Open): number => {
    if (set.startOn !== null) {
      return set.personIds.length > 0 ? -1 : 0
    }
    return planned.plan.firmOn !== null ? FIRM : 3
  }
  const byOrder = undecided.toSorted((one, other) => orderOf(one) - orderOf(other))
  type InOrder = { one: Open; order: number; goesFirstFor: PlannedProject | null }
  const inOrder: InOrder[] = []
  /** The ones it waits for come right before it, whatever their own place is. */
  const line = (one: Open, order: number, next: PlannedProject | null): void => {
    const isIn = (it: Open): boolean => inOrder.some((other) => other.one === it)
    if (isIn(one)) {
      return
    }
    // For one that gets no place, nothing has to go first. One that keeps its start comes below.
    const isFixed =
      one.set.startOn !== null ||
      one.planned.plan.durationWeeks === null ||
      circleWith(one.planned, projects) !== null
    const first = isFixed ? [] : waitsFor(one.planned, projects)
    for (const other of byOrder) {
      if (first.includes(other.planned)) {
        line(other, order, one.planned)
      }
    }
    const isAhead = byOrder
      .slice(0, byOrder.indexOf(one))
      .some(
        (higher) =>
          !isIn(higher) &&
          undecided.indexOf(higher) < undecided.indexOf(one) &&
          higher.planned.plan.durationWeeks !== null &&
          !isWaitingFor(higher.planned, one.planned, projects),
      )
    inOrder.push({ one, order, goesFirstFor: isAhead ? next : null })
  }
  for (const one of byOrder) {
    const order = orderOf(one)
    if (order <= FIRM) {
      line(one, order, null)
    }
  }
  // Then what those with a start wait for, so that it can end before that. A firm date is a promise,
  // so it does not lose its place to them.
  for (const { planned, set } of open) {
    if (set.startOn === null || circleWith(planned, projects)) {
      continue
    }
    const first = waitsFor(planned, projects)
    for (const one of byOrder) {
      if (first.includes(one.planned)) {
        line(one, AFTER_FIRM, planned)
      }
    }
  }
  for (const one of byOrder) {
    line(one, orderOf(one), null)
  }

  /** Where everything ends up after placing each project once. */
  type Round = Pick<Schedule, 'placed' | 'unplaced'> & {
    /** Also those without a place, with only what a person has set. */
    decided: PlannedProject[]
    commitments: Commitment[]
  }

  /** Places every project once, given which ones support pauses if this is the `outcome`. */
  const placeAll = (outcome: readonly Commitment[]): Round => {
    const placed: Placement[] = []
    const unplaced: Unplaced[] = []
    const decided: PlannedProject[] = []
    const commit = (planned: PlannedProject): Commitment[] => {
      const span = busyDaysIn(planned, { periods: withTurns, today, commitments: outcome })
      return span ? [{ planned, ...span }] : []
    }
    let commitments = settled.flatMap((one) => commit(one))
    /** What is placed before a group, whatever the priority of its projects. */
    let group = { order: NaN, commitments }
    /** As decided this time, or else the last time. */
    const latestOf = (one: PlannedProject): PlannedProject => {
      const isSame = ({ project }: PlannedProject): boolean => project.id === one.project.id
      return (
        decided.find((other) => isSame(other)) ??
        outcome.find(({ planned }) => isSame(planned))?.planned ??
        one
      )
    }
    const lastFor = (planned: PlannedProject): LastToEnd | null =>
      waitsFor(planned, projects).length === 0
        ? null
        : lastToEnd(planned, {
            periods: withTurns,
            today,
            projects: projects.map((one) => latestOf(one)),
          })
    for (const { one: placing, order, goesFirstFor } of inOrder) {
      const { planned, set } = placing
      if (order !== group.order) {
        group = { order, commitments }
      }
      const last = lastFor(planned)
      const ready = readyOn(firstDay, last)
      const result = place(placing, commitments, outcome, last)
      if (typeof result === 'string') {
        const isChanged = !isSameChoice(choiceOf(planned), set)
        const who = whoFor(placing)
        const { ownerId } = planned.project
        const tried: readonly string[] = {
          set: set.personIds,
          owner: ownerId === null ? [] : [ownerId],
          first: [],
        }[who]
        const { durationWeeks } = planned.plan
        const isIdle = pausedOn(planned, tried, period, {
          periods: withTurns,
          commitments: outcome,
        })
        const until =
          set.dueOn ??
          (durationWeeks === null || set.startOn === null
            ? period.endOn
            : finishOn(set.startOn, workdaysIn(durationWeeks, period.team.bufferShare), isIdle))
        const since = latest(set.startOn ?? ready, firstDay)
        const isInTime = ({ from, to }: Span): boolean => to >= since && from <= until
        const candidates =
          who === 'first' ? period.team.members.map(({ personId }) => [personId]) : [tried]
        const causes =
          result === 'no-room'
            ? causesFor(planned, set, candidates, { commitments, outcome, ready })
            : []
        const around = {
          period,
          periods: withTurns,
          commitments: group.commitments,
          outcome,
          firstDay: ready,
        }
        const circle = circleWith(planned, projects)
        const waits = circle ? { planned: circle, end: null, isAtBest: false } : last
        const hasRoomHigher = candidates.some(
          (one) => findDates(planned, set, one, around) !== null,
        )
        const sooner = { ...around, commitments, firstDay }
        const isHeldUp =
          result === 'waits' ||
          (result === 'no-room' &&
            set.startOn === null &&
            ready > firstDay &&
            candidates.some((one) => findDates(planned, set, one, sooner) !== null))
        const support = causes.includes('support')
          ? turnsDuring({ from: since, to: until }, tried)
          : []
        const off = tried.flatMap((personId) =>
          timeOffOf(personId, periods)
            .filter((span) => causes.includes('off') && isInTime(span))
            .map((span) => ({ personId, span })),
        )
        const isBusy = result === 'no-room' && causes.join(',') !== 'off'
        const besides = commitments.filter(
          (one) =>
            isBusy &&
            isInTime(one) &&
            one.planned.plan.personIds.some((personId) => tried.includes(personId)),
        )
        unplaced.push({
          planned,
          reason: result,
          waits: isHeldUp && waits ? { ...waits, isCircle: circle !== null } : null,
          who,
          keeps: set,
          isChanged,
          support,
          off,
          besides: besides.map((one) => one.planned),
          causes,
          hasRoomHigher,
        })
      } else if (!isSameChoice(choiceOf(planned), result)) {
        placed.push({ ...result, goesFirstFor })
      }
      const next = withChoice(planned, typeof result === 'string' ? set : result)
      decided.push(next)
      commitments = [...commitments, ...commit(next)]
    }
    return { placed, unplaced, decided, commitments }
  }

  // A project can pause for one that is placed later, so place them again until nothing moves.
  let result = placeAll(commitmentsOf({ ...whole, periods: withTurns }))
  for (let pass = 1; pass < MAX_PASSES; pass += 1) {
    const next = placeAll(result.commitments)
    const isSettled =
      JSON.stringify(datesIn(next.commitments)) === JSON.stringify(datesIn(result.commitments))
    result = next
    if (isSettled) {
      break
    }
  }

  const left = inPeriod.filter(
    (one) =>
      one.project.finishedOn === null &&
      hasLeft(one.plan.personIds) &&
      undecided.every(({ planned }) => planned !== one),
  )
  const late = projects
    .filter((one) => one.period?.teamId === period.teamId)
    .flatMap((one) => overrunOf(one, whole) ?? [])
    // Finished before the period starts, it takes no time from the projects in it.
    .filter(({ expected }) => expected === null || expected >= period.startOn)
  const idsLeft = new Set(left.map(({ project }) => project.id))
  const after: WholePlan = {
    ...whole,
    periods: withTurns,
    projects: projects.map(
      (one) => result.decided.find(({ project }) => project.id === one.project.id) ?? one,
    ),
  }
  return {
    turns,
    turnsOff: turnsOff(period, periods, today),
    conflicts: conflictsIn(period, after)
      .filter(({ planned: { project } }) => !idsLeft.has(project.id))
      .map((one) => {
        const { project, plan } = one.planned
        // Days that are over do not change anymore.
        const span = { from: latest(project.startOn ?? today, today), to: project.dueOn ?? today }
        const support = one.shortage?.isOnSupport === true ? turnsDuring(span, plan.personIds) : []
        return { ...one, support }
      }),
    placed: result.placed,
    unplaced: result.unplaced,
    ending: inPeriod
      .filter(
        (one) =>
          projectState(one.project, today) === 'active' &&
          one.project.dueOn === null &&
          !areAllDone(one.issues) &&
          late.every(({ planned }) => planned !== one),
      )
      .flatMap((planned) => {
        const dueOn = plannedEnd(planned, after)
        return dueOn === null ? [] : { planned, dueOn }
      }),
    left,
    kept: open
      .filter(({ planned, set }) => {
        const isChanged = [...result.placed, ...result.unplaced].some(
          (one) => one.planned === planned,
        )
        const isSet = set.startOn !== null || set.dueOn !== null || set.personIds.length > 0
        return isSet && !isChanged && !left.includes(planned) && !isPast(planned)
      })
      .map(({ planned }) => planned),
    // The others get new dates that leave time for it.
    pausing: newPauses(whole, { ...whole, periods: withTurns }, result.commitments)
      .filter(({ planned }) => projectState(planned.project, today) === 'active')
      .map((one) => {
        const overrun = overrunOf(one.planned, whole) ? null : overrunOf(one.planned, after)
        const { end, expected = null } = overrun ?? {}
        return {
          ...one,
          late: end !== undefined && expected !== null ? { end, expected } : null,
          support: one.spans.flatMap((span) => turnsDuring(span, one.planned.plan.personIds)),
        }
      }),
    leaving: projects
      .filter(({ project }) => projectState(project, today) === 'active')
      .flatMap((planned) =>
        planned.plan.personIds.flatMap((personId) => {
          const wasLeaving = leavingOn(personId, planned, whole)
          const spans = leftToOthers(personId, planned, after).flatMap((span) =>
            spansWhen(span, (day) => !wasLeaving(day)),
          )
          const support = spans.flatMap((span) => turnsDuring(span, [personId]))
          return spans.length > 0 ? { planned, personId, spans, support } : []
        }),
      ),
    late,
  }
}

/**
 * A turn that leaves a project without the time it needs, pushes it out of the period, or makes a
 * started one late, goes to someone else, as long as more of the plan works out that way.
 */
export const suggestSchedule = (
  period: Period,
  whole: WholePlan,
  /** People who can have more work than the plan shows. They get a project when nobody else can. */
  maybeBusy: readonly string[] = [],
): Schedule => {
  let avoided: AvoidedTurn[] = []
  let last = scheduleAvoiding(avoided, period, whole, maybeBusy)
  let best = last
  /** What support can be the reason for. Too many projects at once is not. */
  const problemsIn = ({
    placed,
    unplaced,
    conflicts,
    pausing,
  }: Schedule): (Placement | Unplaced | ScheduleConflict | SchedulePausing)[] => [
    ...placed.filter(({ support }) => support.length > 0),
    ...unplaced,
    ...conflicts.filter(({ shortage }) => shortage !== null),
    ...pausing.filter(({ late }) => late !== null),
  ]
  /** A project can have more than one of them. */
  const troubledIn = (schedule: Schedule): number =>
    new Set(problemsIn(schedule).map(({ planned }) => planned.project.id)).size
  // Each time can bring up another turn, or another person for the same one.
  let passes = best.turns.length * period.team.members.length
  while (passes > 0) {
    passes -= 1
    const inTheWay = problemsIn(last)
      .flatMap(({ planned, support }) => support.map((one) => ({ ...one, planned })))
      .find(({ isNew, personId, turn }) => isNew && !isListed(avoided, personId, turn))
    if (!inTheWay) {
      break
    }
    // One at a time, so that nobody gives away more turns than it takes.
    avoided = [...avoided, inTheWay]
    last = scheduleAvoiding(avoided, period, whole, maybeBusy)
    if (troubledIn(last) < troubledIn(best)) {
      best = last
    }
  }
  return best
}

/** The first day that a suggestion can use. */
const firstDayFor = ({ startOn }: Period, today: Day): Day =>
  nextWorkday(latest(addDays(today, 1), startOn))
