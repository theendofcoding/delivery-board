/** The plan, grouped by person: who does what, and when. */
import { Fragment, type ReactElement, type ReactNode } from 'react'
import { addDays, type Day, formatDay, latest, type Span } from '../core/day.ts'
import type { Period, PlannedProject } from '../core/model.ts'
import { leftToOthers } from '../core/schedule.ts'
import { findGaps, findOverload, overrunOf, undatedProjects } from '../core/staffing.ts'
import { isAway } from '../core/support.ts'
import { projectLimit, timeOffOf, turnsOf } from '../core/team.ts'
import {
  hiddenFor,
  hiddenIn,
  hiddenText,
  listOf,
  overloadText,
  peopleCount,
  plural,
  spanText,
} from './parts.tsx'
import { barText, BarTip, DraftBar, type Place, placeOf, ProjectBar } from './ProjectBar.tsx'
import { projectHref } from './route.ts'
import { MemberDialog } from './TeamDialogs.tsx'
import { positionIn, spanIn, TodayLine } from './timeline.tsx'
import type { BarDrag } from './useBarDrag.ts'
import { useDialog } from './useDialog.ts'
import type { Workspace } from './useWorkspace.ts'

type Shared = { period: Period; workspace: Workspace; drag: BarDrag }

type Stint = Span & {
  key: string
  name: string
  lane: number
  /** How many names take a second line on a phone, up to this one. */
  second: number
  what: { planned: PlannedProject; place: Place } | { kind: 'support' | 'off' }
}

/**
 * On a wide screen, what follows each other shares a lane. On a phone, everything has its own line,
 * with its name above it. The styles know which one it is.
 */
const heightOf = (lanes: number, lines: number, second: number): string =>
  `var(--lane) * ${lanes} + var(--line-step) * ${lines} + var(--second-line) * ${second}`
const topOf = (lane: number, line: number, second: number): string =>
  `calc(${heightOf(lane, line, second)} + var(--first-top))`
/** On a phone, a longer name than this can need a second line. */
const ONE_LINE = 40

/** The name of a bar, for a phone. It starts with the bar, or further left when it needs the room. */
const LineName = ({
  text,
  href,
  from,
  top,
  period,
}: {
  text: string
  href?: string
  from: Day
  top: string
  period: Period
}): ReactElement => {
  return (
    // The bar has the same name and link for screen readers and the keyboard.
    <span className="line-name" aria-hidden="true" style={{ top }}>
      <span style={{ width: `${positionIn(period, from)}%` }} />
      {href === undefined ? (
        <b>{text}</b>
      ) : (
        <a tabIndex={-1} href={href}>
          {text}
        </a>
      )}
    </span>
  )
}

const awayStints = (
  kind: 'support' | 'off',
  spans: readonly Span[],
): Omit<Stint, 'lane' | 'second'>[] =>
  spans.map(({ from, to }, index) => ({
    from,
    to,
    key: `${kind} ${index}`,
    name: kind === 'support' ? 'Support' : 'Off',
    what: { kind },
  }))

/** What fills a row in the period, stacked so that nothing covers anything else. */
const stintsOf = (
  personId: string | null,
  projects: readonly PlannedProject[],
  period: Period,
  workspace: Workspace,
): Stint[] => {
  const { periods } = workspace
  const work = projects.flatMap((planned) => {
    const place = placeOf(planned, period, workspace)
    const { from, to } = place ?? {}
    if (!place || from === undefined || to === undefined) {
      return []
    }
    const name = barText(planned, period, personId, workspace)
    return { from, to, key: planned.project.id, name, what: { planned, place } }
  })
  const laneEnds: Day[] = []
  let second = 0
  return [
    ...work,
    ...(personId === null
      ? []
      : [
          ...awayStints('support', turnsOf(personId, periods)),
          ...awayStints('off', timeOffOf(personId, periods)),
        ]),
  ]
    .filter(({ from, to }) => from <= period.endOn && to >= period.startOn)
    .toSorted((one, other) => one.from.localeCompare(other.from))
    .map((stint) => {
      const free = laneEnds.findIndex((end) => end < stint.from)
      const lane = free === -1 ? laneEnds.length : free
      laneEnds[lane] = stint.to
      if (stint.name.length > ONE_LINE) {
        second += 1
      }
      return { ...stint, lane, second }
    })
}

const gapText = (gap: Span, period: Period, today: Day): string => {
  const isOver = gap.to < period.endOn
  if (gap.from === today) {
    return isOver
      ? `No project now, until ${formatDay(addDays(gap.to, 1), today)}`
      : 'No project now'
  }
  return isOver
    ? `No project from ${spanText(gap, today)}`
    : `No project from ${formatDay(gap.from, today)}`
}

const Row = ({
  personId,
  title,
  onEdit,
  children,
  projects,
  gaps,
  period,
  workspace,
  drag,
}: Shared & {
  personId: string | null
  title: string
  onEdit?: (() => void) | undefined
  children: ReactNode
  projects: readonly PlannedProject[]
  gaps?: readonly Span[]
}): ReactElement => {
  const { today } = workspace
  const { draft } = drag
  const stints = stintsOf(personId, projects, period, workspace)
  const lanes = Math.max(...stints.map(({ lane }) => lane + 1), 1)
  const isTarget = draft?.toRow === personId
  const isFromHere = isTarget && draft.fromRow === personId
  // In its own row, the bar moves along its lane. In another one, it goes where there is room, or on
  // top of the last lane: a row that grows would push the next one away from under the pointer.
  const freeLane = Array.from({ length: lanes }, (_, lane) => lane).find((lane) =>
    stints.every(
      (one) =>
        one.lane !== lane || !draft || one.from > draft.shown.to || one.to < draft.shown.from,
    ),
  )
  const ownLine = isFromHere ? stints.findIndex(({ key }) => key === draft.projectId) : -1
  const second = stints.at(-1)?.second ?? 0
  const draftTop = topOf(
    stints[ownLine]?.lane ?? freeLane ?? lanes - 1,
    ownLine === -1 ? Math.max(stints.length - 1, 0) : ownLine,
    stints[ownLine]?.second ?? second,
  )
  const before = draft && workspace.projects.find(({ project }) => project.id === draft.projectId)
  const beforePlace = before ? placeOf(before, period, workspace) : null
  const shared = { period, workspace, hasTitle: true }
  return (
    <li
      className="time-row"
      data-row={personId ?? ''}
      data-target={(isTarget && !isFromHere) || undefined}
    >
      <div className="what">
        {onEdit ? (
          <button
            type="button"
            className="name"
            title="Time off and projects at once"
            onClick={onEdit}
          >
            {title}
          </button>
        ) : (
          <b>{title}</b>
        )}
        {children}
      </div>
      <div
        className="track"
        style={{
          minHeight: `calc(${heightOf(lanes, Math.max(stints.length, 1), second)} + var(--rest))`,
        }}
      >
        <TodayLine period={period} today={today} />
        {gaps?.map(({ from, to }) => (
          <span key={from} className="gap" aria-hidden="true" style={spanIn(period, from, to)} />
        ))}
        {stints.map(({ key, name, what, from, to, ...stint }, line) => {
          const top = topOf(stint.lane, line, stint.second)
          if ('planned' in what) {
            const { planned } = what
            return (
              <Fragment key={key}>
                <LineName
                  text={name}
                  href={projectHref(planned.project.id)}
                  {...{ from, top, period }}
                />
                <ProjectBar {...shared} {...what} drag={drag} row={personId} top={top} />
              </Fragment>
            )
          }
          return (
            <Fragment key={key}>
              <LineName text={name} {...{ from, top, period }} />
              <span
                className="stint"
                data-kind={what.kind}
                style={{ ...spanIn(period, from, to), top }}
              >
                <span>{name}</span>
              </span>
              <BarTip
                title={name}
                about={spanText({ from, to }, today)}
                {...{ from, period, top }}
              />
            </Fragment>
          )
        })}
        {isTarget && before && beforePlace && (
          <DraftBar {...shared} before={before} place={beforePlace} draft={draft} top={draftTop} />
        )}
      </div>
    </li>
  )
}

type Room = { text: string; isUrgent: boolean }

/** The person's projects that go on for longer than the plan says, up to when. */
export const lateProjects = (
  personId: string,
  period: Period,
  workspace: Workspace,
): { id: string; expected: string | null; text: string }[] =>
  workspace.projects
    .filter(({ plan }) => plan.personIds.includes(personId))
    .flatMap((one) => overrunOf(one, workspace) ?? [])
    .filter(({ expected }) => expected === null || expected >= period.startOn)
    .map(({ planned: { project }, expected }) => {
      const when =
        expected === null
          ? 'is overdue'
          : `needs until ${formatDay(expected, workspace.today)} at best`
      return { id: project.id, expected, text: `“${project.title}” ${when}` }
    })

/** When someone on the team has nothing to do. With a hidden project, nobody can say. */
const gapsOf = (personId: string, period: Period, workspace: Workspace): Span[] =>
  period.endOn >= workspace.today && hiddenFor(personId, workspace) > 0
    ? []
    : findGaps(personId, period, workspace)

/** Whether someone has too much at once, or nothing to do. Only what is true today is urgent. */
const roomOf = (personId: string, period: Period, workspace: Workspace): Room[] => {
  const { projects, today } = workspace
  const isOnTeam = period.team.members.some((one) => one.personId === personId)
  const overload = findOverload(personId, period, workspace)
  const [gap, next] = isOnTeam ? gapsOf(personId, period, workspace) : []
  const undated = undatedProjects(personId, projects, period)
  const room: Room[] = []
  if (overload) {
    room.push({ text: overloadText(overload, today), isUrgent: true })
  }
  const hidden = period.endOn < today ? 0 : hiddenFor(personId, workspace)
  if (hidden > 0) {
    room.push({
      text: hiddenText(hidden),
      isUrgent: false,
    })
  }
  if (undated > 0 && (gap !== undefined || hidden > 0)) {
    room.push({
      text: `On ${plural(undated, 'project')} without a start date`,
      isUrgent: false,
    })
  } else if (gap) {
    const isLast = next !== undefined && next.to >= period.endOn
    const later = next && (isLast ? `from ${formatDay(next.from, today)}` : spanText(next, today))
    const again = later === undefined ? '' : `, and again ${later}`
    room.push({
      text: `${gapText(gap, period, today)}${again}`,
      isUrgent: gap.from === today,
    })
  }
  // Someone could count on the time after it, although it is not finished by then.
  for (const { text, expected } of lateProjects(personId, period, workspace)) {
    const isInGap = gap !== undefined && (expected === null || expected >= gap.from)
    room.push({ text: isInGap ? `But ${text}` : text, isUrgent: true })
  }
  for (const one of projects) {
    if (!one.plan.personIds.includes(personId)) {
      continue
    }
    const spans = leftToOthers(personId, one, workspace).filter(
      ({ from, to }) => from <= period.endOn && to >= period.startOn,
    )
    if (spans.length === 0) {
      continue
    }
    const when = listOf(spans.map((span) => spanText(span, today)))
    room.push({
      text: `No time for “${one.project.title}” ${when}, because of support`,
      isUrgent: false,
    })
  }
  const off = timeOffOf(personId, workspace.periods).filter(({ to }) => to >= today)
  for (const turn of turnsOf(personId, workspace.periods)) {
    if (turn.to < latest(today, period.startOn) || turn.from > period.endOn) {
      continue
    }
    const rest = { from: latest(turn.from, today), to: turn.to }
    if (!isAway(personId, rest, workspace.periods, turn)) {
      continue
    }
    const during = off.filter(({ from, to }) => from <= turn.to && to >= turn.from)
    const days = listOf(during.map((span) => spanText(span, today)))
    const text = `Off ${days}, during their support turn ${spanText(turn, today)}`
    room.push({ text, isUrgent: true })
  }
  return room
}

const PersonRow = ({
  personId,
  onEdit,
  ...shared
}: Shared & {
  personId: string
  /** Only for someone on the team. */
  onEdit?: () => void
}): ReactElement => {
  const isOnTeam = onEdit !== undefined
  const { period, workspace } = shared
  const { projects, nameOf } = workspace
  const { team } = period
  const gaps = isOnTeam ? gapsOf(personId, period, workspace) : []
  const isInRotation = team.members.some((one) => one.personId === personId && one.takesTurns)
  const facts = [
    `Up to ${plural(projectLimit(team, personId), 'project')} at once`,
    team.supportPeople > 0 && !isInRotation && 'takes no support turns',
  ].filter((one) => one !== false)
  return (
    <Row
      {...shared}
      personId={personId}
      title={nameOf(personId)}
      onEdit={onEdit}
      projects={projects.filter(({ plan }) => plan.personIds.includes(personId))}
      gaps={undatedProjects(personId, projects, period) > 0 ? [] : gaps}
    >
      <small>{isOnTeam ? facts.join(', ') : 'Not on the team'}</small>
      {roomOf(personId, period, workspace).map(({ text, isUrgent }) => (
        <small key={text} className={isUrgent ? 'warning' : undefined}>
          {text}
        </small>
      ))}
    </Row>
  )
}

/** Who on the team has more projects at once than their number, from today on. */
export const overloadedIn = (period: Period, workspace: Workspace): string[] =>
  period.team.members
    .map(({ personId }) => personId)
    .filter((personId) => findOverload(personId, period, workspace))

export const gapSummary = (workspace: Workspace, period: Period): string => {
  const { projects, today } = workspace
  if (period.endOn < today) {
    return ''
  }
  const free = period.team.members.flatMap(({ personId }) => {
    const [gap] = gapsOf(personId, period, workspace)
    return gap ? { gap, isWaiting: undatedProjects(personId, projects, period) > 0 } : []
  })
  const overloaded = overloadedIn(period, workspace).length
  const waiting = free.filter(({ isWaiting }) => isWaiting).length
  const first = latest(today, period.startOn)
  const now = free.filter(({ gap, isWaiting }) => !isWaiting && gap.from === first).length
  const later = free.length - waiting - now
  return [
    overloaded > 0 &&
      `${peopleCount(overloaded)} ${overloaded === 1 ? 'has' : 'have'} too many projects at once.`,
    free.length === 0 &&
      period.team.members.every(({ personId }) => hiddenFor(personId, workspace) === 0) &&
      'Everyone has a project, support, or time off, without a gap of a week or more.',
    now > 0 &&
      `${peopleCount(now)} ${now === 1 ? 'has' : 'have'} no project ${first === today ? 'now' : 'when the period starts'}.`,
    later > 0 && `${peopleCount(later)} ${later === 1 ? 'has' : 'have'} a gap later in the period.`,
    waiting > 0 &&
      `${peopleCount(waiting)} ${waiting === 1 ? 'has' : 'have'} a gap and a project without a start date.`,
  ]
    .filter((one) => one !== false)
    .join(' ')
}

/** The people with a row: the team, and anyone else who works on a project of this period. */
export const peopleIn = (
  period: Period,
  projects: readonly PlannedProject[],
): { team: string[]; others: string[] } => {
  const team = period.team.members.map(({ personId }) => personId)
  const others = projects
    .filter(({ plan }) => plan.periodId === period.id)
    .flatMap(({ plan }) => plan.personIds)
    .filter((personId) => !team.includes(personId))
  return { team, others: [...new Set(others)] }
}

export const ByPerson = (shared: Shared): ReactElement => {
  const { period, workspace } = shared
  const { projects } = workspace
  const { team, others } = peopleIn(period, projects)
  const hasProjects = projects.some(({ plan }) => plan.periodId === period.id)
  const hasHidden = hiddenIn(workspace, [period]).length > 0
  const free = projects.filter(
    ({ project, plan }) =>
      plan.periodId === period.id && plan.personIds.length === 0 && project.finishedOn === null,
  )
  const isOver = period.endOn < workspace.today
  const [openId, setOpenId] = useDialog<string>(period.id)
  const open = period.team.members.find((one) => one.personId === openId)
  return (
    <>
      <ul>
        <Row {...shared} personId={null} title="Nobody yet" projects={free}>
          <small>
            {free.length > 0 &&
              `${plural(free.length, 'project')} ${isOver ? 'without anyone' : 'to give to someone'}`}
            {free.length === 0 &&
              !hasHidden &&
              (hasProjects
                ? 'Every project has someone on it.'
                : `No projects in this period${isOver ? '' : ' yet'}.`)}
          </small>
        </Row>
        {team.map((personId) => (
          <PersonRow
            key={personId}
            {...shared}
            personId={personId}
            onEdit={() => {
              setOpenId(personId)
            }}
          />
        ))}
        {others.map((personId) => (
          <PersonRow key={personId} {...shared} personId={personId} />
        ))}
      </ul>
      {open && (
        <MemberDialog
          workspace={workspace}
          team={period.team}
          member={open}
          onClose={() => {
            setOpenId(null)
          }}
        />
      )}
    </>
  )
}
