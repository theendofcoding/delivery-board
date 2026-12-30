import type { ReactElement } from 'react'
import type { Member, Period, Team } from '../core/model.ts'
import { projectState } from '../core/planning.ts'
import { projectLimit } from '../core/team.ts'
import type { TeamFields } from '../ports.ts'
import {
  BackToSuggestion,
  goToNeighbor,
  hiddenIn,
  listOf,
  NOT_BLANK,
  once,
  peopleCount,
  plural,
  SavedInput,
  Setting,
  spanText,
} from './parts.tsx'
import { PersonFinder } from './PersonFinder.tsx'
import { changeRotation } from './planChanges.ts'
import { planHref, useIsFromSuggestion } from './route.ts'
import { MemberDialog } from './TeamDialogs.tsx'
import { useDialog } from './useDialog.ts'
import type { Selection } from './useSelection.ts'
import type { Workspace } from './useWorkspace.ts'

const PersonItem = ({
  member,
  team,
  workspace,
  onEdit,
}: {
  member: Member
  team: Team
  workspace: Workspace
  onEdit: () => void
}): ReactElement => {
  const { projects, nameOf, periods, planStore, run, today } = workspace
  const { personId, takesTurns, timeOff } = member
  const name = nameOf(personId)
  const coming = timeOff.filter(({ to }) => to >= today).map((span) => spanText(span, today))
  const facts = [
    `Up to ${plural(projectLimit(team, personId), 'project')} at once${member.projectsAtOnce === null ? '' : ` (the team’s default is ${team.projectsAtOnce})`}`,
    team.supportPeople > 0 && (takesTurns ? 'takes support turns' : 'takes no support turns'),
    coming.length > 0 && `off ${listOf(coming)}`,
  ].filter((one) => one !== false)
  const remove = (button: HTMLElement): void => {
    const goOn = goToNeighbor(button, 'who')
    const open = projects.filter(
      ({ project, plan, period }) =>
        period?.teamId === team.id &&
        projectState(project, today) !== 'finished' &&
        plan.personIds.includes(personId),
    )
    // With nobody on support at a time, turns do not count.
    const turns = periods
      .filter(({ teamId }) => teamId === team.id && team.supportPeople > 0)
      .flatMap((period) => period.turns)
      .filter(({ to, personIds }) => to >= today && personIds.includes(personId)).length
    const own = periods.filter(({ teamId, endOn }) => teamId === team.id && endOn >= today)
    const hidden = hiddenIn(workspace, own).filter(({ personIds }) =>
      personIds.includes(personId),
    ).length
    const names = [
      ...open.map(({ project }) => `“${project.title}”`),
      ...(hidden === 0 ? [] : [plural(hidden, 'hidden project')]),
      ...(turns === 0 ? [] : [plural(turns, 'support turn')]),
    ]
    const left = names.length === 0 ? '' : ` Their name is still on ${listOf(names)}.`
    void run(async () => planStore.removeMember(team.id, personId), {
      notice: {
        text: `Removed ${name} from ${team.name}.${left}`,
        undo: async () =>
          run(async () =>
            planStore.saveMember(team.id, personId, member, team.members.indexOf(member)),
          ),
      },
    }).then((outcome) => {
      if (outcome === 'saved') {
        goOn()
      }
    })
  }
  return (
    <li>
      <div className="what">
        <b>{name}</b>
        <small>{facts.join(', ')}</small>
      </div>
      <div className="actions">
        <button type="button" className="quiet" aria-label={`Edit ${name}`} onClick={onEdit}>
          Edit
        </button>
        <button
          type="button"
          className="quiet"
          aria-label={`Remove ${name}`}
          onClick={once(remove)}
        >
          Remove
        </button>
      </div>
    </li>
  )
}

/** Shows what the buffer does to a project of this many weeks. */
const EXAMPLE_WEEKS = 5

const Settings = ({
  team,
  period,
  workspace,
}: {
  team: Team
  period: Period
  workspace: Workspace
}): ReactElement => {
  const { nameOf, planStore, run } = workspace
  const isFromSuggestion = useIsFromSuggestion()
  const save = (fields: Partial<TeamFields>): void => {
    void run(async () => planStore.updateTeam(team.id, fields))
  }
  const exceptions = team.members.flatMap(({ personId, projectsAtOnce }) =>
    projectsAtOnce === null ? [] : `${nameOf(personId)} has ${projectsAtOnce}`,
  )
  return (
    <>
      <section className="panel">
        <h2>Team settings</h2>
        <div className="settings">
          <SavedInput
            label="Team name"
            value={team.name}
            required
            pattern={NOT_BLANK}
            onSave={(name) => {
              save({ name })
            }}
          />
          <Setting
            label="Projects at once, per person"
            hint={`The default for everyone on the team, counting their projects on other teams too. A suggested schedule never gives anyone more, and the plan warns when someone has more. ${
              exceptions.length === 0
                ? 'To give one person another number, edit them in the list above.'
                : `${exceptions.length === 1 ? 'One exception' : 'Exceptions'}: ${listOf(exceptions)}.`
            }`}
            type="number"
            min="1"
            max="9"
            required
            value={String(team.projectsAtOnce)}
            onSave={(count) => {
              save({ projectsAtOnce: Number(count) })
            }}
          />
          <Setting
            label="Buffer (%)"
            hint={`Added to how long every project takes, for what always comes up: a day off, a sick day, an urgent question. ${EXAMPLE_WEEKS} weeks become ${plural(EXAMPLE_WEEKS * (1 + team.bufferShare), 'week')}. A project that has an end date keeps it, and its page offers the new one.`}
            type="number"
            min="0"
            max="100"
            required
            value={String(Math.round(team.bufferShare * 100))}
            onSave={(percent) => {
              save({ bufferShare: Number(percent) / 100 })
            }}
          />
        </div>
      </section>
      <section className="panel">
        <h2>Support rotation</h2>
        <div className="settings">
          <Setting
            label="People on support at a time"
            hint={
              team.supportPeople === 0
                ? 'There is no rotation, so the buffer has to cover support.'
                : 'Someone on support has one fewer project during their turn. With 0, there is no rotation.'
            }
            name="supportPeople"
            type="number"
            min="0"
            max="9"
            required
            value={String(team.supportPeople)}
            onSave={(count) =>
              void changeRotation(workspace, team, { supportPeople: Number(count) })
            }
          />
          {team.supportPeople > 0 && (
            <Setting
              label="Weeks in a turn"
              hint={
                <>
                  “Suggest a schedule” fills the turns, or you choose people{' '}
                  <a href={planHref(period.id, 'person')}>in the plan</a>.
                </>
              }
              type="number"
              min="1"
              max="26"
              required
              value={String(team.supportWeeks)}
              onSave={(weeks) =>
                void changeRotation(workspace, team, { supportWeeks: Number(weeks) })
              }
            />
          )}
        </div>
        {isFromSuggestion && <BackToSuggestion />}
      </section>
    </>
  )
}

export const TeamView = ({
  workspace,
  selection: { team, period },
}: {
  workspace: Workspace
  selection: Selection
}): ReactElement => {
  const [openId, setOpenId] = useDialog<string>(team.id)
  const open = team.members.find((one) => one.personId === openId)
  return (
    <main>
      <section className="band">
        <div className="page">
          <div className="heading">
            <div>
              <h1>{team.name}</h1>
              <p>{team.members.length === 0 ? 'Nobody yet' : peopleCount(team.members.length)}</p>
            </div>
          </div>
        </div>
      </section>

      <div className="page team">
        <section>
          <h2>People</h2>
          <p>
            {team.members.length === 0 ? (
              'Add the people who work together. They stay on the team from one period to the next.'
            ) : (
              <>
                They stay on the team from one period to the next.{' '}
                {workspace.projects.some(({ plan }) => plan.periodId === period.id) ? (
                  <a href={planHref(period.id, 'person')}>See what everyone works on</a>
                ) : (
                  <a href={planHref(period.id, 'priority')}>Plan {period.name}</a>
                )}
              </>
            )}
          </p>
          <PersonFinder key={team.id} team={team} workspace={workspace} />
          <ul className="members">
            {team.members.map((member) => (
              <PersonItem
                key={member.personId}
                member={member}
                team={team}
                workspace={workspace}
                onEdit={() => {
                  setOpenId(member.personId)
                }}
              />
            ))}
          </ul>
        </section>
        <Settings key={team.id} team={team} period={period} workspace={workspace} />
      </div>

      {open && (
        <MemberDialog
          key={open.personId}
          workspace={workspace}
          team={team}
          member={open}
          onClose={() => {
            setOpenId(null)
          }}
        />
      )}
    </main>
  )
}
