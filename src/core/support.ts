/** The support rotation: its turns, what is wrong with one, and who could take it. */
import { type Around, type AroundToday, fullOn, pausedOn } from './calendar.ts'
import {
  addDays,
  type Day,
  daysOf,
  earliest,
  isWithin,
  isWorkday,
  latest,
  type Span,
} from './day.ts'
import type { Member, Period, PlannedProject, Turn } from './model.ts'
import { byFirstDifference } from './sorting.ts'
import { isInOneOf, timeOffOf, turnsOf } from './team.ts'

/** The turns of a period, one after the other, including those that nobody is on yet. */
export const turnsIn = (period: Period): Turn[] => {
  if (period.team.supportPeople === 0) {
    return []
  }
  const turns: Turn[] = []
  let from = period.startOn
  while (from <= period.endOn) {
    const start = from
    // A turn stops early for the end of the period, or for one that already has its own dates.
    const last = [
      addDays(start, period.team.supportWeeks * 7 - 1),
      period.endOn,
      ...period.turns.filter((one) => one.from > start).map((one) => addDays(one.from, -1)),
    ].reduce((one, other) => earliest(one, other))
    const turn = period.turns.find((one) => isWithin(start, one)) ?? {
      from: start,
      to: last,
      personIds: [],
    }
    turns.push(turn)
    from = addDays(turn.to, 1)
  }
  return turns
}

/**
 * The turns that are still right after the period's dates or the team's settings changed. When they
 * start on other days than before, those that have not started make place for new ones. So do turns
 * that nobody is on. None goes on after the period.
 */
export const turnsToKeep = (before: Period, after: Period, today: Day): Turn[] => {
  const isSameRhythm =
    before.startOn === after.startOn &&
    before.team.supportWeeks === after.team.supportWeeks &&
    after.team.supportPeople > 0
  return before.turns
    .filter(
      ({ from, personIds }) =>
        personIds.length > 0 && (isSameRhythm || from <= today) && from <= after.endOn,
    )
    .map((turn) => (turn.to > after.endOn ? { ...turn, to: after.endOn } : turn))
}

/** The first turn that nobody is on, and that is not over. */
export const nextOpenTurn = (period: Period, today: Day): Turn | undefined =>
  turnsIn(period).find(({ to, personIds }) => to >= today && personIds.length === 0)

/** Missing fewer working days than this is not a reason to give a turn to someone else. */
const DAYS_AWAY = 3

/**
 * Whether someone is off for three working days or more of what is left of a turn, or for all of a
 * turn that is shorter.
 */
export const isAway = (
  personId: string,
  rest: Span,
  periods: readonly Period[],
  /** Someone who gets only the rest of a turn has to be there for some of that. */
  turn: Span = rest,
): boolean => {
  const timeOff = timeOffOf(personId, periods)
  const missed = daysOf(rest).filter((day) => isWorkday(day) && isInOneOf(timeOff, day)).length
  return missed > 0 && missed >= Math.min(DAYS_AWAY, daysOf(turn).filter(isWorkday).length)
}

/** Who is off during what is left of a turn that they are on. */
export const turnsOff = (period: Period, periods: readonly Period[], today: Day): OnTurn[] =>
  turnsIn(period)
    .filter(({ to }) => to >= today)
    .flatMap((turn) =>
      turn.personIds
        .filter((id) => period.team.members.some(({ personId }) => personId === id))
        .filter((id) => isAway(id, { from: latest(turn.from, today), to: turn.to }, periods, turn))
        .map((personId) => ({ personId, turn })),
    )

/** Whether all of their projects can go on during the turn, because there is place for one more. */
const hasRoom = (personId: string, turn: Span, period: Period, around: Around): boolean => {
  const isFull = fullOn(personId, period, around)
  return daysOf(turn).every((day) => !isWorkday(day) || !isFull(day))
}

export type TurnProblem = 'not-on-team' | 'not-in-rotation' | 'away' | 'project-pauses'

/** What to know about someone on a turn. None of it stops the team from choosing them. */
export const turnProblems = (
  personId: string,
  turn: Turn,
  period: Period,
  around: AroundToday,
): TurnProblem[] => {
  const { periods, commitments, today } = around
  const member = period.team.members.find((one) => one.personId === personId)
  if (!member) {
    return ['not-on-team']
  }
  const problems: TurnProblem[] = []
  if (!member.takesTurns) {
    problems.push('not-in-rotation')
  }
  const rest = { from: latest(turn.from, today), to: turn.to }
  const timeOff = timeOffOf(personId, periods)
  const daysThere = daysOf(rest).filter((day) => isWorkday(day) && !isInOneOf(timeOff, day))
  const isProjectPaused = commitments.some((one) => {
    const { personIds } = one.planned.plan
    const own = one.planned.period ?? period
    const isPaused = pausedOn(one.planned, personIds, own, around)
    return (
      one.planned.project.finishedOn === null &&
      personIds.includes(personId) &&
      daysThere.some((day) => isWithin(day, one) && isPaused(day))
    )
  })
  if (isAway(personId, rest, periods, turn)) {
    problems.push('away')
  }
  if (isProjectPaused) {
    problems.push('project-pauses')
  }
  return problems
}

export type TurnSuggestion = {
  turn: Turn
  /** Who is on it now. */
  before: string[]
  missing: number
  /** Who gets it right before or after another turn, although others share the rotation. */
  again: { personId: string; inARow: number }[]
  /** Everyone else in the rotation, and what speaks against them, when someone gets it again. */
  passedOver: PassedOver[]
}

/** `projects` are those that would not have the time they need, or that would pause. */
type PassedOver = { personId: string; reason: Reason; projects: PlannedProject[] }

/**
 * `project` means that one of theirs would not have the time it needs, and `next-to` that they have the
 * turn before or after it.
 */
type Reason = 'off' | 'other-team' | 'project' | 'turns' | 'full' | 'next-to'

/** Someone on a turn. */
export type OnTurn = { personId: string; turn: Turn }

/** A turn that someone gets only if nobody else can, because this project needs their time. */
export type AvoidedTurn = OnTurn & { planned: PlannedProject }

export const isListed = (list: readonly OnTurn[], personId: string, turn: Turn): boolean =>
  list.some((one) => one.personId === personId && one.turn.from === turn.from)

/** Fills the turns that are not over, so that everyone gets about as many. */
export const suggestTurns = (
  period: Period,
  around: AroundToday,
  /** Only when nobody else can. */
  avoided: readonly AvoidedTurn[] = [],
): TurnSuggestion[] => {
  const { periods, commitments, today } = around
  let turns = turnsIn(period)
  const suggestions: TurnSuggestion[] = []

  const others = periods.filter((one) => one.id !== period.id)
  const withOthers = (): Period[] => [...others, { ...period, turns }]

  /** What is over does not count: whoever is back or free by now can take the rest of a turn. */
  const restOf = ({ from, to }: Turn): Span => ({ from: latest(from, today), to })
  const isOff = (personId: string, turn: Turn): boolean => isAway(personId, restOf(turn), periods)
  const isElsewhere = (personId: string, turn: Turn): boolean => {
    const rest = restOf(turn)
    return turnsOf(personId, others).some(({ from, to }) => from <= rest.to && rest.from <= to)
  }
  const turnsWith = (personId: string): number =>
    turns.filter(({ personIds }) => personIds.includes(personId)).length

  const reasonAgainst = (personId: string, turn: Turn, most: number): Reason => {
    if (isOff(personId, turn)) {
      return 'off'
    }
    if (isElsewhere(personId, turn)) {
      return 'other-team'
    }
    if (isListed(avoided, personId, turn)) {
      return 'project'
    }
    if (turnsWith(personId) > most) {
      return 'turns'
    }
    return hasRoom(personId, restOf(turn), period, around) ? 'next-to' : 'full'
  }
  /** Projects of theirs that go on during a turn, and would not if they had it. */
  const pausedBy = (personId: string, turn: Turn): PlannedProject[] => {
    const filled = { ...turn, personIds: [personId] }
    const after = periods.map((one) =>
      one.id === period.id
        ? { ...one, turns: [...turns.filter(({ from }) => from !== turn.from), filled] }
        : one,
    )
    return commitments
      .filter(({ planned }) => planned.plan.personIds.includes(personId))
      .filter(({ planned, from, to }) => {
        const { personIds } = planned.plan
        const own = planned.period ?? period
        const wasPaused = pausedOn(planned, personIds, own, around)
        const isPaused = pausedOn(planned, personIds, own, { periods: after, commitments })
        return daysOf(restOf(turn)).some(
          (day) =>
            isWorkday(day) && isWithin(day, { from, to }) && isPaused(day) && !wasPaused(day),
        )
      })
      .map(({ planned }) => planned)
  }
  const passOver = (personId: string, turn: Turn, most: number): PassedOver => {
    const reason = reasonAgainst(personId, turn, most)
    if (reason === 'full') {
      return { personId, reason, projects: pausedBy(personId, turn) }
    }
    const needed = avoided.filter((one) => reason === 'project' && isListed([one], personId, turn))
    return { personId, reason, projects: needed.map(({ planned }) => planned) }
  }
  /** Counts the turns that are filled by now, so the last one of a row says how long it is. */
  const inARow = (personId: string, turn: Turn): number => {
    const all = turnsOf(personId, withOthers())
    const countFrom = (start: Turn, isNext: (one: Turn, of: Turn) => boolean): number => {
      const next = all.find((one) => isNext(one, start))
      return next ? countFrom(next, isNext) + 1 : 0
    }
    return (
      countFrom(turn, (one, of) => addDays(one.to, 1) === of.from) +
      countFrom(turn, (one, of) => addDays(of.to, 1) === one.from) +
      1
    )
  }

  const pick = (turn: Turn): Member | undefined => {
    /** What decides who gets a turn, from top to bottom. The lowest gets it. */
    type Score = {
      avoided: number
      turns: number
      full: number
      near: number
      lastOn: Day
    }
    const scoreOf = ({ personId }: Member): Score => ({
      avoided: isListed(avoided, personId, turn) ? 1 : 0,
      turns: turnsWith(personId),
      full: hasRoom(personId, restOf(turn), period, around) ? 0 : 1,
      near: turnsOf(personId, withOthers()).some(
        ({ from, to }) => addDays(to, 1) === turn.from || addDays(turn.to, 1) === from,
      )
        ? 1
        : 0,
      lastOn: turnsOf(personId, withOthers())
        .filter(({ from }) => from < turn.from)
        .reduce((last, { to }) => (to > last ? to : last), ''),
    })
    return period.team.members
      .filter(
        ({ personId, takesTurns }) =>
          takesTurns &&
          !turn.personIds.includes(personId) &&
          !isOff(personId, turn) &&
          !isElsewhere(personId, turn),
      )
      .map((member) => ({ member, score: scoreOf(member) }))
      .toSorted(
        byFirstDifference(
          (one, other) => one.score.avoided - other.score.avoided,
          (one, other) => one.score.turns - other.score.turns,
          (one, other) => one.score.full - other.score.full,
          (one, other) => one.score.near - other.score.near,
          (one, other) => one.score.lastOn.localeCompare(other.score.lastOn),
        ),
      )[0]?.member
  }

  const isOnTeam = (id: string): boolean =>
    period.team.members.some(({ personId }) => personId === id)
  for (const open of turns) {
    if (open.to < today) {
      continue
    }
    const { personIds: before } = open
    let turn = { ...open, personIds: before.filter((id) => isOnTeam(id)) }
    while (turn.personIds.length < period.team.supportPeople) {
      const next = pick(turn)
      if (!next) {
        break
      }
      const filled = { ...turn, personIds: [...turn.personIds, next.personId] }
      turns = turns.map((one) => (one.from === filled.from ? filled : one))
      turn = filled
    }
    const missing = Math.max(period.team.supportPeople - turn.personIds.length, 0)
    if (missing === 0 && turn.personIds.join(',') === before.join(',')) {
      continue
    }
    const rest = period.team.members.filter(
      ({ personId, takesTurns }) => takesTurns && !turn.personIds.includes(personId),
    )
    const again = turn.personIds
      .filter((personId) => rest.length > 0 && !before.includes(personId))
      .map((personId) => ({ personId, inARow: inARow(personId, turn) }))
      .filter((one) => one.inARow > 1)
    // This turn did not count yet when they were compared.
    const most = Math.max(...again.map(({ personId }) => turnsWith(personId) - 1))
    const passedOver =
      again.length === 0 ? [] : rest.map(({ personId }) => passOver(personId, turn, most))
    suggestions.push({ turn, before, missing, again, passedOver })
  }
  return suggestions
}
