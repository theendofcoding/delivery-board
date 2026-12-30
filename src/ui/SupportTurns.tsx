import type { ReactElement } from 'react'
import { commitmentsOf } from '../core/calendar.ts'
import { latest, type Span } from '../core/day.ts'
import type { Period, PlannedProject, Turn } from '../core/model.ts'
import { leftToOthers, pausesOf } from '../core/schedule.ts'
import { type TurnProblem, turnProblems, turnsIn } from '../core/support.ts'
import { timeOffOf } from '../core/team.ts'
import { BackToSuggestion, listOf, spanText } from './parts.tsx'
import { focusNext, teamHref, useIsFromSuggestion } from './route.ts'
import type { Workspace } from './useWorkspace.ts'

const PROBLEM_TEXT: Record<Exclude<TurnProblem, 'project-pauses' | 'away'>, string> = {
  'not-on-team': 'is not on the team',
  'not-in-rotation': 'is not in the rotation',
}

/** "is off Jan 10 to Jan 18", for the time off that a turn falls in. Empty without any. */
export const awayText = (
  personId: string,
  turn: Turn,
  { periods, today }: Pick<Workspace, 'periods' | 'today'>,
): string => {
  const spans = timeOffOf(personId, periods).filter(
    ({ from, to }) => from <= turn.to && to >= latest(turn.from, today),
  )
  return spans.length === 0 ? '' : `is off ${listOf(spans.map((span) => spanText(span, today)))}`
}

const titlesOf = (projects: readonly PlannedProject[]): string =>
  listOf(projects.map(({ project }) => `“${project.title}”`))

/** The name of the field with this person on this turn. */
export const turnField = (turn: Turn, personId: string): string =>
  `support ${turn.from} ${personId}`

const TurnRow = ({
  turn,
  period,
  workspace: { projects, periods, today, nameOf, planStore, run },
}: {
  turn: Turn
  period: Period
  workspace: Workspace
}): ReactElement => {
  const dates = spanText(turn, today)
  const { personIds } = turn
  const commitments = commitmentsOf({ projects, periods, today })
  const choose = (place: number, personId: string): void => {
    const next = personIds.filter((_, index) => index !== place)
    if (personId !== '') {
      next.splice(place, 0, personId)
    }
    void run(async () => planStore.saveTurn(period.id, { ...turn, personIds: next }), {
      notice: {
        text: `${next.length === 0 ? 'Nobody is' : `${listOf(next.map((id) => nameOf(id)))} ${next.length === 1 ? 'is' : 'are'}`} on support ${dates} now.`,
        undo: async () => run(async () => planStore.saveTurn(period.id, turn)),
      },
    })
  }
  const places = Math.max(period.team.supportPeople, personIds.length)
  return (
    <li>
      <span>{dates}</span>
      <div>
        {Array.from({ length: places }, (_, place) => place).map((place) => {
          const chosen = personIds[place] ?? ''
          const options = period.team.members
            .map(({ personId }) => personId)
            .filter((personId) => personId === chosen || !personIds.includes(personId))
          return (
            <select
              key={place}
              name={turnField(turn, chosen)}
              aria-label={`On support, ${dates}${places > 1 ? `, person ${place + 1}` : ''}`}
              value={chosen}
              onChange={(event) => {
                choose(place, event.target.value)
              }}
            >
              <option value="">Nobody</option>
              {[...options, ...(chosen === '' || options.includes(chosen) ? [] : [chosen])].map(
                (personId) => (
                  <option key={personId} value={personId}>
                    {nameOf(personId)}
                  </option>
                ),
              )}
            </select>
          )
        })}
        {personIds.map((personId) => {
          const problems = turnProblems(personId, turn, period, { periods, commitments, today })
          const whole = { projects, periods, today }
          const during = (spansOf: (one: PlannedProject) => Span[]): PlannedProject[] =>
            projects.filter(
              (one) =>
                one.plan.personIds.includes(personId) &&
                spansOf(one).some(({ from, to }) => from <= turn.to && to >= turn.from),
            )
          const pausing = during((one) => pausesOf(one, whole))
          const leaving = during((one) => leftToOthers(personId, one, whole))
          const textOf = (problem: TurnProblem): string =>
            problem === 'project-pauses'
              ? `has no room, so ${titlesOf(pausing)} ${pausing.length === 1 ? 'pauses' : 'pause'}`
              : problem === 'away'
                ? awayText(personId, turn, { periods, today })
                : PROBLEM_TEXT[problem]
          const texts = [
            ...problems.map((problem) => textOf(problem)),
            ...(leaving.length > 0 ? [`has no time for ${titlesOf(leaving)}`] : []),
          ]
          return (
            texts.length > 0 && (
              <small key={personId} className="warning">
                {nameOf(personId)} {texts.join(', and ')}.
              </small>
            )
          )
        })}
      </div>
    </li>
  )
}

/** A rotation of one person takes most of their time. That is a choice, but not one to miss. */
export const OnlyOne = ({
  period: { team },
  nameOf,
  onLeave,
}: {
  period: Period
  nameOf: Workspace['nameOf']
  /** Right before the link opens in this tab. */
  onLeave?: () => void
}): ReactElement | null => {
  const [first, ...others] = team.members.filter(({ takesTurns }) => takesTurns)
  if (!first || others.length > 0) {
    return null
  }
  return (
    <p>
      Only {nameOf(first.personId)} can take turns, so every turn takes room from their projects.
      Without a rotation, the buffer has to cover support.{' '}
      <a
        href={teamHref(team.id)}
        onClick={({ metaKey, ctrlKey, shiftKey }) => {
          if (metaKey || ctrlKey || shiftKey) {
            return
          }
          onLeave?.()
          focusNext('supportPeople')
        }}
      >
        Change the rotation
      </a>
    </p>
  )
}

/** Who looks after support, turn by turn. */
export const SupportTurns = ({
  period,
  workspace,
  onBack,
}: {
  period: Period
  workspace: Workspace
  /** When the suggestion of this screen led here. */
  onBack: (() => void) | undefined
}): ReactElement => (
  <section className="page">
    <div className="panel">
      <h2>Support turns</h2>
      <p>
        Someone on support has one fewer project during their turn. “Suggest a schedule” shares the
        turns, and you can choose anyone yourself. How the rotation works is on the{' '}
        <a href={teamHref(period.teamId)}>Team page</a>.
      </p>
      <OnlyOne period={period} nameOf={workspace.nameOf} />
      <ul className="turns">
        {turnsIn(period)
          .filter(({ to }) => to >= workspace.today)
          .map((turn) => (
            <TurnRow key={turn.from} turn={turn} period={period} workspace={workspace} />
          ))}
      </ul>
      {(useIsFromSuggestion() || onBack) && <BackToSuggestion onBack={onBack} />}
    </div>
  </section>
)
