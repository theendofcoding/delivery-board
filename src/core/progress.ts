/** Finished issues against all issues, over time, and when they should all be finished. */
import { addDays, type Day, daysBetween, daysOf } from './day.ts'
import { currentStatus, type Issue, type Project, statusOn } from './model.ts'

export type Progress = { done: number; total: number }
export type ProgressPoint = Progress & { on: Day }

const isDoneOn = (issue: Issue, day: Day): boolean => statusOn(issue, day) === 'done'

/** Finished issues against all known ones, as they stood on a given day. */
export const progressOn = (issues: readonly Issue[], day: Day): Progress => {
  const known = issues.filter((issue) => issue.createdOn <= day)
  return {
    done: known.filter((issue) => isDoneOn(issue, day)).length,
    total: known.length,
  }
}

/** Whether only one question is left: do customers have it? */
export const areAllDone = (issues: readonly Issue[]): boolean =>
  issues.length > 0 && issues.every((issue) => currentStatus(issue) === 'done')

export const progressShare = ({ done, total }: Progress): number => (total === 0 ? 0 : done / total)

/** One point per day, from the project's start to today or the day it finished. */
export const progressHistory = (
  project: Project,
  issues: readonly Issue[],
  today: Day,
): ProgressPoint[] => {
  const { startOn } = project
  if (startOn === null || startOn > today) {
    return []
  }
  return daysOf({ from: startOn, to: project.finishedOn ?? today }).map((on) => ({
    on,
    ...progressOn(issues, on),
  }))
}

export type DayOfChanges = ProgressPoint & {
  added: Issue[]
  finished: Issue[]
  /** Finished before, and not anymore. */
  reopened: Issue[]
}

/** What changed on which day, the latest first. The last one is the start, with nothing to compare. */
export const changesIn = (
  history: readonly ProgressPoint[],
  issues: readonly Issue[],
): DayOfChanges[] =>
  history
    .map((point, index) => {
      const { on } = point
      if (index === 0) {
        return { ...point, added: [], finished: [], reopened: [] }
      }
      const known = issues.filter((issue) => issue.createdOn <= on)
      const before = addDays(on, -1)
      return {
        ...point,
        added: known.filter((issue) => issue.createdOn === on),
        finished: known.filter((issue) => isDoneOn(issue, on) && !isDoneOn(issue, before)),
        reopened: known.filter((issue) => !isDoneOn(issue, on) && isDoneOn(issue, before)),
      }
    })
    .filter(
      ({ added, finished, reopened }, index) =>
        index === 0 || added.length + finished.length + reopened.length > 0,
    )
    .toReversed()

/** Before this, a pace says nothing. */
export const FORECAST_NEEDS = { days: 14, finishedIssues: 3 }

export type Forecast =
  | { kind: 'too-early' }
  | { kind: 'no-pace' }
  /** `latest` is null when nothing finished recently, so the slower pace never gets there. */
  | { kind: 'range'; earliest: Day; latest: Day | null }

/** Expected finish at two paces: since the start, and over the last 14 days. */
export const forecastFinish = (startOn: Day, issues: readonly Issue[], today: Day): Forecast => {
  const now = progressOn(issues, today)
  const elapsed = daysBetween(startOn, today)
  if (elapsed < FORECAST_NEEDS.days || now.done < FORECAST_NEEDS.finishedIssues) {
    return { kind: 'too-early' }
  }
  if (now.done === now.total) {
    return { kind: 'range', earliest: today, latest: today }
  }

  const paceSince = (day: Day): number =>
    (now.done - progressOn(issues, day).done) / daysBetween(day, today)
  const paces = [paceSince(startOn), paceSince(addDays(today, -FORECAST_NEEDS.days))]
  const fast = Math.max(...paces)
  if (fast <= 0) {
    return { kind: 'no-pace' }
  }

  const slow = Math.min(...paces)
  const finishAt = (pace: number): Day => addDays(today, Math.ceil((now.total - now.done) / pace))
  return { kind: 'range', earliest: finishAt(fast), latest: slow > 0 ? finishAt(slow) : null }
}
