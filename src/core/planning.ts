/** The state, the dates, and the priority of a project. */
import { type Day, isWithin, type Span } from './day.ts'
import type { Period, PlannedProject, Project, ProjectPlan } from './model.ts'

export type ProjectState = 'active' | 'not-started' | 'finished'

export const projectState = (project: Project, today: Day): ProjectState => {
  if (project.finishedOn !== null) {
    return 'finished'
  }
  return project.startOn !== null && project.startOn <= today ? 'active' : 'not-started'
}

/**
 * What changes in the plan of a project when its end goes from one date to another. `planned` is the
 * project before the change, also when this undoes it. Only what changes, because someone else may have
 * marked the end as firm in the meantime.
 */
export const endMemory = (
  { project, plan }: PlannedProject,
  { from, to }: { from: Day | null; to: Day | null },
  today: Day,
): Partial<Pick<ProjectPlan, 'firmOn' | 'firstDueOn'>> => {
  const before = project.dueOn
  const isUndo = to === before
  const after = isUndo ? from : to
  if (after === before) {
    return {}
  }
  const isMoved = before !== null && projectState(project, today) !== 'not-started'
  return {
    // Without an end date, there is nothing to be firm about.
    ...((before === null || after === null) && { firmOn: isUndo ? plan.firmOn : null }),
    ...(isMoved && plan.firstDueOn === null && { firstDueOn: isUndo ? null : before }),
  }
}

/** The end date that people counted on, or `null` when it is still the same or there was none. */
export const earlierEnd = ({
  project,
  plan,
}: Pick<PlannedProject, 'project' | 'plan'>): Day | null => {
  const before = plan.firmOn ?? plan.firstDueOn
  return before === project.dueOn ? null : before
}

/** The last period that was over before the project was delivered, and that it moved out of. */
export const cameFrom = (
  { plan }: PlannedProject,
  periods: readonly Period[],
): Period | undefined => periods.find(({ id }) => id === plan.leftPeriodIds.at(-1))

type Dates = Pick<Project, 'startOn' | 'dueOn'>

/** The dates after a change. One that would now be on the wrong side of the other is emptied. */
export const moveDates = (
  { startOn, dueOn }: Dates,
  change: { startOn: Day | null } | { dueOn: Day | null },
): Dates => {
  const next = { startOn, dueOn, ...change }
  if (next.startOn === null || next.dueOn === null || next.startOn <= next.dueOn) {
    return next
  }
  return 'startOn' in change ? { ...next, dueOn: null } : { ...next, startOn: null }
}

/** The dates that still make sense in another period: a start in it, and an end from there on. */
export const datesIn = ({ startOn, dueOn }: Dates, { from, to }: Span): Dates => {
  const start = startOn !== null && isWithin(startOn, { from, to }) ? startOn : null
  const isEndFine = dueOn !== null && dueOn >= from && (dueOn <= to || start !== null)
  return { startOn: start, dueOn: isEndFine ? dueOn : null }
}

/** The projects that a period did not finish before it was over, and that then moved out of it. */
export const movedOutOf = ({ id }: Period, projects: readonly PlannedProject[]): PlannedProject[] =>
  projects.filter(({ plan }) => plan.leftPeriodIds.includes(id))

export const byPriority = (projects: readonly PlannedProject[]): PlannedProject[] =>
  projects.toSorted((one, other) => one.plan.rank - other.plan.rank)

/** Whether a project comes before another one. Those of an earlier period do. */
export const isAbove = (one: PlannedProject, other: PlannedProject): boolean =>
  (one.period?.startOn ?? '').localeCompare(other.period?.startOn ?? '') < 0 ||
  (one.period?.startOn === other.period?.startOn &&
    (one.plan.rank < other.plan.rank ||
      (one.plan.rank === other.plan.rank && one.project.id < other.project.id)))

/**
 * The rank for a project that joins a period: after all the others. `plans` also has those of projects
 * that nobody sees now, so that no two get the same rank once their source is back.
 */
export const lastRank = (plans: readonly ProjectPlan[], periodId: string | null): number =>
  Math.max(0, ...plans.filter((plan) => plan.periodId === periodId).map(({ rank }) => rank)) + 1

/** The rank that puts a project at a place among the others, which keep theirs. */
export const rankAt = (
  others: readonly PlannedProject[],
  place: number,
  /** Of the same period, also of projects that nobody sees now. */
  plans: readonly ProjectPlan[] = [],
): number => {
  const before = others[place - 1]?.plan.rank
  const after = others[place]?.plan.rank
  const ranks = plans.map(({ rank }) => rank)
  if (before === undefined) {
    return Math.min(after ?? 2, ...ranks) - 1
  }
  if (after === undefined) {
    return Math.max(before, ...ranks) + 1
  }
  return (before + Math.min(after, ...ranks.filter((rank) => rank > before))) / 2
}
