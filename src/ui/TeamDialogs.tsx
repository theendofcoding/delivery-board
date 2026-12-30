import { type ReactElement, useEffect, useRef, useState } from 'react'
import { busyDays } from '../core/calendar.ts'
import type { Span } from '../core/day.ts'
import type { Member, Team } from '../core/model.ts'
import { allPeriods } from '../core/periods.ts'
import { DEFAULT_SETTINGS, turnsOf } from '../core/team.ts'
import type { MemberFields } from '../ports.ts'
import {
  AddButton,
  afterClick,
  Checkbox,
  DATE_LIMITS,
  Dialog,
  Field,
  listOf,
  NOT_BLANK,
  plural,
  readForm,
  SavedInput,
  spanText,
} from './parts.tsx'
import { focusNext, goTo, slugFor, teamHref } from './route.ts'
import type { Outcome, Workspace } from './useWorkspace.ts'

/** The dates someone is away. Each change saves on its own. */
const TimeOff = ({
  member: { timeOff },
  workspace: { today },
  onSave,
}: {
  member: Member
  workspace: Workspace
  onSave: (change: {
    from: Member['timeOff']
    to: Member['timeOff']
    added: Span | null
  }) => Promise<Outcome>
}): ReactElement => {
  const [from, setFrom] = useState('')
  // One click can leave the form and remove other dates, before the first of both is saved.
  const latestRef = useRef(timeOff)
  useEffect(() => {
    latestRef.current = timeOff
  }, [timeOff])
  const save = async (added: Span | null, removed: Span): Promise<Outcome> => {
    const before = latestRef.current
    const others = before.filter((span) => span.from !== removed.from || span.to !== removed.to)
    latestRef.current = [...others, ...(added ? [added] : [])].toSorted((one, other) =>
      one.from.localeCompare(other.from),
    )
    const outcome = await onSave({ from: before, to: latestRef.current, added })
    if (outcome !== 'saved') {
      latestRef.current = timeOff
    }
    return outcome
  }
  const add = (form: HTMLFormElement, to: string): void => {
    const span = { from, to }
    void save(span, span).then((outcome) => {
      if (outcome !== 'saved') {
        return
      }
      form.reset()
      setFrom('')
    })
  }
  return (
    <section>
      <h3>Time off</h3>
      <p>
        Only add longer absences, such as a week or more. The buffer covers the rest. Time off added
        on another team counts too.
      </p>
      {timeOff.length > 0 && (
        <ul className="changes">
          {timeOff.map((span) => {
            const text = spanText(span, today)
            return (
              <li key={`${span.from} ${span.to}`} className="with-action">
                <span>{text}</span>
                <button
                  type="button"
                  aria-label={`Remove ${text}`}
                  onClick={() => void save(null, span)}
                >
                  Remove
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <form
        className="inline"
        onBlur={({ currentTarget: form, relatedTarget }) => {
          // Someone who leaves without "Add" expects these dates to save, like the other fields.
          if (form.contains(relatedTarget) || form.matches(':active') || !form.checkValidity()) {
            return
          }
          const to = readForm(form)('to')
          afterClick(() => {
            add(form, to)
          })
        }}
        onSubmit={(event) => {
          event.preventDefault()
          add(event.currentTarget, readForm(event.currentTarget)('to'))
        }}
      >
        <Field label="First day off">
          <input
            type="date"
            required
            {...DATE_LIMITS}
            value={from}
            onChange={(event) => {
              setFrom(event.target.value)
            }}
          />
        </Field>
        <Field label="Last day off">
          <input
            name="to"
            type="date"
            required
            min={from === '' ? DATE_LIMITS.min : from}
            max={DATE_LIMITS.max}
          />
        </Field>
        <button type="submit">Add</button>
      </form>
    </section>
  )
}

/** One person on a team. Every field saves on its own. */
export const MemberDialog = ({
  workspace,
  team,
  member,
  onClose,
}: {
  workspace: Workspace
  team: Team
  member: Member
  onClose: () => void
}): ReactElement => {
  const { nameOf, planStore, run } = workspace
  const { personId } = member
  const name = nameOf(personId)
  const save = async (
    fields: Partial<MemberFields>,
    before: Partial<MemberFields>,
    text: string,
  ): Promise<Outcome> =>
    run(async () => planStore.saveMember(team.id, personId, fields), {
      notice: {
        text,
        undo: async () => run(async () => planStore.saveMember(team.id, personId, before)),
      },
    })
  return (
    <Dialog title={name} onClose={onClose}>
      <SavedInput
        label="Projects at once"
        type="number"
        min="1"
        max="9"
        placeholder={`${team.projectsAtOnce}, the team’s default`}
        value={member.projectsAtOnce === null ? '' : String(member.projectsAtOnce)}
        onSave={(count) => {
          const projectsAtOnce = count === '' ? null : Number(count)
          const { projectsAtOnce: before } = member
          void save(
            { projectsAtOnce },
            { projectsAtOnce: before },
            `${name} can have up to ${plural(projectsAtOnce ?? team.projectsAtOnce, 'project')} at once now.`,
          )
        }}
      />
      {team.supportPeople > 0 && (
        <Checkbox
          label="Takes support turns"
          checked={member.takesTurns}
          onChange={(takesTurns) =>
            void save(
              { takesTurns },
              { takesTurns: !takesTurns },
              `${name} ${takesTurns ? 'takes' : 'no longer takes'} support turns.`,
            )
          }
        />
      )}
      <TimeOff
        member={member}
        workspace={workspace}
        onSave={async ({ from, to, added }) => {
          const touched = workspace.projects.filter((one) => {
            const busy = one.project.finishedOn === null ? busyDays(one, workspace) : null
            return (
              added !== null &&
              one.plan.personIds.includes(personId) &&
              busy !== null &&
              busy.from <= added.to &&
              busy.to >= added.from
            )
          })
          const turns = turnsOf(personId, workspace.periods).filter(
            (turn) =>
              added !== null &&
              turn.to >= workspace.today &&
              turn.from <= added.to &&
              turn.to >= added.from,
          )
          const things = [
            ...touched.map(({ project }) => `“${project.title}”`),
            ...turns.map((turn) => `their support turn ${spanText(turn, workspace.today)}`),
          ]
          const check = things.length === 0 ? '' : ` It overlaps with ${listOf(things)}.`
          return save(
            { timeOff: to },
            { timeOff: from },
            `Changed the time off of ${name}.${check}`,
          )
        }}
      />
    </Dialog>
  )
}

/** An id that reads well in a link, and that no other team has. */
const idFor = (name: string, teams: readonly Team[]): string => {
  const slug = slugFor(name)
  const first = slug === '' ? 'team' : slug
  const isTaken = (id: string): boolean => teams.some((one) => one.id === id)
  let id = first
  for (let number = 2; isTaken(id); number += 1) {
    id = `${first}-${number}`
  }
  return id
}

/** Where the plan of a new team starts. */
export const firstPeriodName = ({ today }: Workspace): string => {
  const team: Team = { ...DEFAULT_SETTINGS, id: '', name: '', members: [] }
  return allPeriods([team], [], today).periods[0]?.name ?? ''
}

export const NewTeamForm = ({
  workspace: { teams, planStore, run },
  onDone,
}: {
  workspace: Workspace
  onDone?: () => void
}): ReactElement => {
  const [isSaving, setIsSaving] = useState(false)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const name = readForm(event.currentTarget)('name')
        const team: Team = {
          ...DEFAULT_SETTINGS,
          id: idFor(name, teams),
          name,
          members: [],
        }
        setIsSaving(true)
        void run(async () => planStore.createTeam(team)).then((outcome) => {
          setIsSaving(false)
          if (outcome !== 'saved') {
            return
          }
          focusNext('who')
          goTo(teamHref(team.id))
          onDone?.()
        })
      }}
    >
      <Field label="Team name">
        <input name="name" required pattern={NOT_BLANK} maxLength={60} data-first />
      </Field>
      <AddButton isSaving={isSaving}>Create team</AddButton>
    </form>
  )
}

export const NewTeamDialog = ({
  workspace,
  onClose,
}: {
  workspace: Workspace
  onClose: () => void
}): ReactElement => (
  <Dialog title="New team" closeText="Cancel" onClose={onClose}>
    <NewTeamForm workspace={workspace} onDone={onClose} />
    <p>
      You add its people next. It plans by quarter, starting with {firstPeriodName(workspace)}, and
      you can change those dates on its Plan page. All teams share the backlog.
    </p>
  </Dialog>
)
