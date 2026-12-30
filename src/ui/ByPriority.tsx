/** The plan, grouped by priority: one row for each project. */
import { type ReactElement, useState } from 'react'
import { busyDays } from '../core/calendar.ts'
import { addDays, type Day, daysBetween, daysOf, formatDay, isWorkday } from '../core/day.ts'
import type { Period, PlannedProject } from '../core/model.ts'
import { cameFrom, earlierEnd, projectState } from '../core/planning.ts'
import { areAllDone, FORECAST_NEEDS, progressOn } from '../core/progress.ts'
import { pausesOf } from '../core/schedule.ts'
import { type Health, healthOf, signalsFor } from '../core/signals.ts'
import { expectedFinish, finishAsPlanned } from '../core/staffing.ts'
import {
  finishText,
  hasLeft,
  MoveSelect,
  peopleText,
  plural,
  progressText,
  sentence,
  Signals,
  spanText,
} from './parts.tsx'
import { changePriority, moveToPeriod } from './planChanges.ts'
import { DraftBar, placeOf, ProjectBar } from './ProjectBar.tsx'
import { projectHref } from './route.ts'
import { TodayLine } from './timeline.tsx'
import type { BarDrag } from './useBarDrag.ts'
import type { Workspace } from './useWorkspace.ts'

type Shared = { period: Period; workspace: Workspace; drag: BarDrag }

const BAR_TOP = '18px'

/** What someone drags by its number, for the backlog below. */
export const DRAGGED_PROJECT = 'application/x-plankeeper-project'

/** " (was Jan 6)", when an end date is not the one that people counted on. */
const earlierEndText = (planned: Pick<PlannedProject, 'project' | 'plan'>, today: Day): string => {
  const before = earlierEnd(planned)
  return before === null ? '' : ` (was ${formatDay(before, today)})`
}

/** Who works on it. While nobody does, also who answers for it. */
export const staffText = (
  { project: { ownerId }, plan: { personIds } }: PlannedProject,
  nameOf: Workspace['nameOf'],
): string =>
  `${peopleText(personIds, nameOf)}${ownerId !== null && personIds.length === 0 ? `, owned by ${nameOf(ownerId)}` : ''}`

/** From when to when, and whether the end is firm. */
export const datesText = ({ project, plan }: PlannedProject, today: string): string => {
  const { startOn } = project
  const endOn = project.finishedOn ?? project.dueOn
  if (startOn === null && endOn === null) {
    return 'Not planned yet'
  }
  const isFirm = plan.firmOn !== null && endOn !== null
  const after =
    project.finishedOn === null
      ? `${isFirm ? ', firm' : ''}${earlierEndText({ project, plan }, today)}`
      : ''
  if (startOn === null) {
    return `No start date, ${project.finishedOn === null ? 'ends' : 'finished'} ${formatDay(endOn ?? '', today)}${after}`
  }
  return endOn === null
    ? `From ${formatDay(startOn, today)}, no end date${after}`
    : `${formatDay(startOn, today)} to ${formatDay(endOn, today)}${after}`
}

/** Whether it was delivered when the plan said, or `null` while it is open or had no end date. */
export const deliveredText = ({ project, plan }: PlannedProject, today: Day): string | null => {
  const { finishedOn, dueOn } = project
  if (finishedOn === null || dueOn === null) {
    return null
  }
  const days = daysBetween(dueOn, finishedOn)
  const end = `${plan.firmOn === null ? 'its end date' : 'its firm end date'} of ${formatDay(dueOn, today)}${earlierEndText({ project, plan }, today)}`
  if (days === 0) {
    return `Delivered on ${end}`
  }
  return `Delivered ${plural(Math.abs(days), 'day')} ${days > 0 ? 'after' : 'before'} ${end}`
}

/** How a project is doing when it has no signal. */
const earlyText = (planned: PlannedProject, workspace: Workspace): string => {
  const { today } = workspace
  const finish = finishAsPlanned(planned, workspace)
  if (finish !== null) {
    return `Expected around ${formatDay(finish, today)}, at its planned pace`
  }
  const { done, total } = progressOn(planned.issues, today)
  // With so few issues, there is never a pace, only what is left.
  return total > 0 && total <= FORECAST_NEEDS.finishedIssues
    ? `${plural(total - done, 'issue')} to go`
    : 'No forecast yet'
}

export const quietText = (planned: PlannedProject, workspace: Workspace): string | undefined => {
  const texts: Partial<Record<Health, string>> = {
    'on-track': 'On track',
    'not-started': 'Not started yet',
    early: earlyText(planned, workspace),
    unplanned: 'No start date yet',
    undated: 'No end date yet',
  }
  return texts[healthOf(planned, workspace)]
}

export const ALL_DONE = 'All issues are done. Do customers have it?'

/** What to say below the progress of a project, next to its signals. */
export const remarkOn = (planned: PlannedProject, workspace: Workspace): string | undefined => {
  const { project, issues } = planned
  if (project.finishedOn !== null) {
    return deliveredText(planned, workspace.today) ?? undefined
  }
  if (areAllDone(issues)) {
    return ALL_DONE
  }
  const { today } = workspace
  const signals = signalsFor(planned, workspace)
  const quiet = signals.length === 0 ? quietText(planned, workspace) : undefined
  const isSaid = signals.some(
    (one) =>
      (one.kind === 'likely-late' && one.earliest !== null) ||
      (one.kind === 'date-at-risk' && one.latest !== null),
  )
  if (isSaid || project.startOn === null || projectState(project, today) !== 'active') {
    return quiet
  }
  const forecast = expectedFinish(project.startOn, planned, workspace)
  if (forecast.kind === 'too-early') {
    // An estimate says more than that there is no end date.
    const isEstimated = project.dueOn === null && finishAsPlanned(planned, workspace) !== null
    return isEstimated ? earlyText(planned, workspace) : (quiet ?? earlyText(planned, workspace))
  }
  if (forecast.kind === 'no-pace') {
    return quiet
  }
  const expected = `expected ${finishText(forecast, today)}`
  // Without an end date, there is no track to be on.
  return quiet === undefined || project.dueOn === null
    ? sentence(expected)
    : `${quiet}, ${expected}`
}

const isWorkBetween = (from: Day, to: Day): boolean =>
  daysOf({ from, to }).some((day) => isWorkday(day))

/** "Paused until Jan 1, for support", or when it will be. */
export const pausedText = (planned: PlannedProject, workspace: Workspace): string | undefined => {
  const { today } = workspace
  const [next] =
    projectState(planned.project, today) === 'active' ? pausesOf(planned, workspace) : []
  if (!next) {
    return undefined
  }
  // A project that is over during the turn says nothing about the end of the pause.
  const isToTheEnd = !isWorkBetween(
    addDays(next.to, 1),
    busyDays(planned, workspace)?.to ?? next.to,
  )
  if (!isWorkBetween(today, addDays(next.from, -1))) {
    return `Paused ${isToTheEnd ? '' : `until ${formatDay(next.to, today)}, `}for support`
  }
  return `Pauses ${isToTheEnd ? `from ${formatDay(next.from, today)}` : spanText(next, today)}, for support`
}

const ProjectRow = ({
  planned,
  period,
  workspace,
  drag,
}: Shared & { planned: PlannedProject }): ReactElement => {
  const { project, issues } = planned
  const { today, nameOf } = workspace
  const place = placeOf(planned, period, workspace)
  const signals = signalsFor(planned, workspace)
  // Before the period, and without dates, there is nothing to say about how it goes.
  const isRunning = period.startOn <= today && place?.kind === 'planned'
  const remark = isRunning || areAllDone(issues) ? remarkOn(planned, workspace) : undefined
  const paused = isRunning ? pausedText(planned, workspace) : undefined
  const from = cameFrom(planned, workspace.periods)
  const { draft } = drag
  const shared = { period, workspace, top: BAR_TOP, hasTitle: false }
  return (
    <>
      <div className="what">
        <a href={projectHref(project.id)}>{project.title}</a>
        {project.finishedOn === null && (
          <MoveSelect
            planned={planned}
            workspace={workspace}
            onMove={(to) => void moveToPeriod(workspace, planned, to)}
          />
        )}
        <small>
          {staffText(planned, nameOf)} · {datesText(planned, today)}
          {from && ` · from ${from.name}`}
        </small>
      </div>
      <div className="track">
        <TodayLine period={period} today={today} />
        {place && <ProjectBar {...shared} planned={planned} place={place} drag={drag} />}
        {place && draft?.projectId === project.id && (
          <DraftBar {...shared} before={planned} place={place} draft={draft} />
        )}
      </div>
      <div className="how">
        <span>{progressText(progressOn(issues, today))}</span>
        {remark !== undefined && <small>{remark}</small>}
        {paused !== undefined && <small>{paused}</small>}
        <Signals signals={signals} today={today} projectId={project.id} />
      </div>
    </>
  )
}

/** The projects to deliver, most important first. Dragging a number, or its arrow keys, changes the order. */
const PriorityList = ({
  projects,
  ...shared
}: Shared & { projects: readonly PlannedProject[] }): ReactElement => {
  const [dragged, setDragged] = useState<string | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const keys = projects.map(({ project }) => project.id)

  const move = (key: string, place: number): void => {
    const moved = projects.find(({ project }) => project.id === key)
    if (!moved || place < 0 || place >= projects.length || keys[place] === key) {
      return
    }
    void changePriority(shared.workspace, projects, moved, place)
  }
  const stop = (): void => {
    setDragged(null)
    setTarget(null)
  }

  return (
    <ol
      onDragLeave={(event) => {
        if (hasLeft(event)) {
          setTarget(null)
        }
      }}
    >
      {projects.map((planned, index) => {
        const { id: key, title } = planned.project
        const from = dragged === null ? -1 : keys.indexOf(dragged)
        const side = index < from ? 'above' : 'below'
        return (
          <li
            key={key}
            className="time-row"
            data-drop={target === key && dragged !== key ? side : undefined}
            onDragOver={(event) => {
              if (dragged === null) {
                return
              }
              event.preventDefault()
              setTarget(key)
            }}
            onDrop={(event) => {
              event.preventDefault()
              if (dragged !== null) {
                move(dragged, index)
              }
              stop()
            }}
          >
            <button
              type="button"
              className="grip"
              draggable
              title="Drag to change the priority"
              aria-label={`Priority ${index + 1}: ${title}. Use the up and down arrow keys to move it.`}
              onDragStart={(event) => {
                event.dataTransfer.setData('text/plain', title)
                event.dataTransfer.setData(DRAGGED_PROJECT, key)
                event.dataTransfer.effectAllowed = 'move'
                setDragged(key)
              }}
              onDragEnd={stop}
              onKeyDown={(event) => {
                const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
                if (step === undefined) {
                  return
                }
                event.preventDefault()
                move(key, index + step)
              }}
            >
              {index + 1}
            </button>
            <ProjectRow {...shared} planned={planned} />
          </li>
        )
      })}
    </ol>
  )
}

export const ByPriority = ({
  projects,
  ...shared
}: Shared & { projects: readonly PlannedProject[] }): ReactElement => {
  const open = projects.filter(({ project }) => project.finishedOn === null)
  const delivered = projects.filter(({ project }) => project.finishedOn !== null)
  return (
    <>
      {open.length > 0 && <PriorityList {...shared} projects={open} />}
      {delivered.length > 0 && (
        <>
          <h2>Delivered</h2>
          <ul>
            {delivered.map((planned) => (
              <li key={planned.project.id} className="time-row">
                <ProjectRow {...shared} planned={planned} />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )
}
