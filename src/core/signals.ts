/** What deserves a conversation this week. Every rule and number is explained in SPEC.md. */
import { addDays, type Day, daysBetween } from './day.ts'
import {
  currentStatus,
  type Issue,
  lastMovedOn,
  type Period,
  type PlannedProject,
  type WholePlan,
} from './model.ts'
import { projectState } from './planning.ts'
import { areAllDone, FORECAST_NEEDS, forecastFinish, progressOn } from './progress.ts'
import { expectedFinish, isDueAfterPeriod, type Shortage, shortageOf } from './staffing.ts'
import { type Wait, waitProblem } from './waiting.ts'

export type Signal =
  /** `earliest` is when it can finish at best, or `null` when the end date has passed. */
  | { kind: 'likely-late'; earliest: Day | null }
  /** `latest` is `null` when nothing was finished lately. */
  | { kind: 'date-at-risk'; latest: Day | null }
  /** Too little is finished for a pace. `expected` is how many issues an even one asks for. */
  | { kind: 'slow-start'; expected: number }
  | { kind: 'nobody-on-it' }
  | { kind: 'stalled'; days: number }
  | { kind: 'scope-grew'; from: number; to: number }
  | { kind: 'blocked'; issues: number }
  | ({ kind: 'short-of-time' } & Shortage)
  | { kind: 'ends-after-period' }
  | { kind: 'waits'; wait: Wait }

const STALLED_AFTER_DAYS = 7
const SCOPE_GROWTH = 0.2

/** The last day anything happened on the project: an issue added or moved. */
const lastActivity = (startOn: Day, issues: readonly Issue[]): Day =>
  issues
    .map((issue) => lastMovedOn(issue) ?? issue.createdOn)
    .reduce((latest, day) => (day > latest ? day : latest), startOn)

const dateSignal = (startOn: Day, planned: PlannedProject, whole: WholePlan): Signal | null => {
  const { today } = whole
  const {
    project: { dueOn },
    issues,
  } = planned
  if (dueOn === null) {
    return null
  }
  if (today > dueOn) {
    return { kind: 'likely-late', earliest: null }
  }
  const forecast = expectedFinish(startOn, planned, whole)
  if (forecast.kind === 'too-early') {
    const { done, total } = progressOn(issues, today)
    const elapsed = daysBetween(startOn, today)
    const length = daysBetween(startOn, dueOn) + 1
    const isEarly = elapsed < Math.min(FORECAST_NEEDS.days, length / 2)
    // Few issues finish in jumps, so a small gap with an even pace means nothing.
    const share = elapsed / length
    return !isEarly && done / total < share / 2
      ? { kind: 'slow-start', expected: Math.max(Math.round(total * share), done + 1) }
      : null
  }
  if (forecast.kind === 'no-pace') {
    return { kind: 'date-at-risk', latest: null }
  }
  const { earliest, latest } = forecast
  if (earliest > dueOn) {
    return { kind: 'likely-late', earliest }
  }
  return latest === null || latest > dueOn ? { kind: 'date-at-risk', latest } : null
}

const isUnstaffed = ({ plan, period }: PlannedProject): boolean =>
  period !== null &&
  period.team.members.length > 0 &&
  period.team.members.every(({ personId }) => !plan.personIds.includes(personId))

/**
 * What deserves a conversation, most urgent first. Only active projects have signals, except the ones
 * that are most useful before the project starts: dates that do not fit, also with those of a project it
 * waits for, and people who left the team.
 */
export const signalsFor = (planned: PlannedProject, whole: WholePlan): Signal[] => {
  const { today } = whole
  const { project, plan, issues } = planned
  const { startOn } = project
  const state = projectState(project, today)
  const late = startOn !== null && state === 'active' ? dateSignal(startOn, planned, whole) : null
  const signals: Signal[] = late ? [late] : []
  const shortage = shortageOf(planned, whole)
  if (shortage) {
    signals.push({ kind: 'short-of-time', ...shortage })
  }
  if (isDueAfterPeriod(planned, today)) {
    signals.push({ kind: 'ends-after-period' })
  }
  const wait = waitProblem(planned, whole)
  if (wait) {
    signals.push({ kind: 'waits', wait })
  }
  const hasPeople = plan.personIds.length > 0
  if (isUnstaffed(planned) && (state === 'active' || (state === 'not-started' && hasPeople))) {
    signals.push({ kind: 'nobody-on-it' })
  }
  if (startOn === null || state !== 'active') {
    return signals
  }

  const quietDays = daysBetween(lastActivity(startOn, issues), today)
  if (quietDays >= STALLED_AFTER_DAYS && !areAllDone(issues)) {
    signals.push({ kind: 'stalled', days: quietDays })
  }

  // Other projects are broken down as they go, so new issues are expected there.
  if (plan.firmOn !== null) {
    const from = progressOn(issues, addDays(startOn, 1)).total
    const to = progressOn(issues, today).total
    if (from > 0 && to >= from * (1 + SCOPE_GROWTH)) {
      signals.push({ kind: 'scope-grew', from, to })
    }
  }

  const blocked = issues.filter((issue) => currentStatus(issue) === 'blocked').length
  if (blocked > 0) {
    signals.push({ kind: 'blocked', issues: blocked })
  }
  return signals
}

/** How a project is doing, in one word: the first one that fits, from top to bottom. */
export type Health =
  | 'delivered'
  | 'late'
  /** With any other signal. */
  | 'attention'
  /** Every issue is done, so someone has to ask whether customers have it. */
  | 'all-done'
  /** Without a start. */
  | 'unplanned'
  /** Without an end, so nobody can say. */
  | 'undated'
  | 'not-started'
  /** Too little is finished to know. */
  | 'early'
  | 'on-track'

export const healthOf = (planned: PlannedProject, whole: WholePlan): Health => {
  const { project, issues } = planned
  if (project.finishedOn !== null) {
    return 'delivered'
  }
  const signals = signalsFor(planned, whole)
  if (signals.some(({ kind }) => kind === 'likely-late')) {
    return 'late'
  }
  if (signals.length > 0) {
    return 'attention'
  }
  if (areAllDone(issues)) {
    return 'all-done'
  }
  if (project.startOn === null) {
    return 'unplanned'
  }
  if (project.dueOn === null) {
    return 'undated'
  }
  if (projectState(project, whole.today) === 'not-started') {
    return 'not-started'
  }
  return forecastFinish(project.startOn, issues, whole.today).kind === 'too-early'
    ? 'early'
    : 'on-track'
}

/** How many projects of a period are doing how. Each one is counted once. */
export const overviewOf = (period: Period, whole: WholePlan): Record<Health, number> => {
  const found = {
    delivered: 0,
    late: 0,
    attention: 0,
    'all-done': 0,
    unplanned: 0,
    undated: 0,
    'not-started': 0,
    early: 0,
    'on-track': 0,
  }
  for (const planned of whole.projects) {
    if (planned.plan.periodId === period.id) {
      found[healthOf(planned, whole)] += 1
    }
  }
  return found
}
