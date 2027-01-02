/** What an issue or a project has to do with others, such as what blocks it, or its original. */
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { type Day, formatDay } from '../core/day.ts'
import {
  currentStatus,
  type Issue,
  type PlannedProject,
  type Project,
  STATUS_LABELS,
} from '../core/model.ts'
import { byPriority } from '../core/planning.ts'
import {
  canRelate,
  isAboutWaiting,
  isRelated,
  matchesOf,
  type Relation,
  RELATIONS,
  withRelation,
} from '../core/relations.ts'
import { byFirstDifference } from '../core/sorting.ts'
import { endOf, waitProblem } from '../core/waiting.ts'
import { Finder } from './Finder.tsx'
import { Icon } from './Icon.tsx'
import { endDayText, Field, plural, SUPPORT, tabFor, waitText } from './parts.tsx'
import { focusSoon, issueHref, projectHref } from './route.ts'
import { reload } from './Texts.tsx'
import type { Workspace } from './useWorkspace.ts'

const LABELS: Record<Relation, string> = {
  'blocked-by': 'Blocked by',
  blocks: 'Blocks',
  'relates-to': 'Relates to',
  'duplicate-of': 'Duplicate of',
  'duplicated-by': 'Duplicated by',
}
/** What each one does, for who chooses. */
const HINTS: Record<'issue' | 'project', Record<Relation, string>> = {
  issue: {
    'blocked-by': 'This issue cannot go on before the other one is done.',
    blocks: 'The other issue cannot go on before this one is done.',
    'relates-to': 'Only a link between the two.',
    'duplicate-of': 'This issue asks for the same work as the other one.',
    'duplicated-by': 'The other issue asks for the same work as this one.',
  },
  project: {
    'blocked-by': 'This project should start after the other one ends.',
    blocks: 'The other project should start after this one ends.',
    'relates-to': 'Only a link between the two. The plan does not change.',
    'duplicate-of': 'This project is the same work as the other one.',
    'duplicated-by': 'The other project is the same work as this one.',
  },
}
/** What a message says about the first one, now and no longer. */
const VERBS: Record<Relation, [now: string, before: string]> = {
  'blocked-by': ['is now blocked by', 'is no longer blocked by'],
  blocks: ['now blocks', 'no longer blocks'],
  'relates-to': ['now relates to', 'no longer relates to'],
  'duplicate-of': ['is now a duplicate of', 'is no longer a duplicate of'],
  'duplicated-by': ['is now duplicated by', 'is no longer duplicated by'],
}

const WAITING = 'are there already, are finished, or would make the two wait for each other'
/** Which ones someone cannot choose. */
const LEFT_OUT: Record<Relation, string> = {
  'blocked-by': WAITING,
  blocks: WAITING,
  'relates-to': 'are there already',
  'duplicate-of': 'are a duplicate of this one',
  'duplicated-by': 'are a duplicate already, or the original of this one',
}

/** Something that is here, and can be at either end. */
type Item =
  | { id: string; isIssue: true; of: Issue; planned: PlannedProject | null }
  | { id: string; isIssue: false; of: Project; planned: PlannedProject }

const itemsOf = ({ projects, support }: Workspace): Item[] => {
  const issueOf =
    (planned: PlannedProject | null) =>
    (issue: Issue): Item => ({ id: issue.id, isIssue: true, of: issue, planned })
  return [
    ...byPriority(projects).flatMap((planned): Item[] => [
      { id: planned.project.id, isIssue: false, of: planned.project, planned },
      ...planned.issues.map(issueOf(planned)),
    ]),
    ...support.map(issueOf(null)),
  ]
}

/** One relation, as it reads from the one that is on screen. */
type Link = { one: Item; other: Item; relation: Relation }

/** When a project that blocks another one is over, or that nobody knows. */
const endText = (planned: PlannedProject, workspace: Workspace): string => {
  const { today } = workspace
  if (planned.project.finishedOn !== null) {
    return 'Delivered'
  }
  const { end, isAtBest } = endOf(planned, workspace)
  if (end === null) {
    return 'No end date yet'
  }
  return end < today
    ? `Overdue since ${formatDay(end, today)}`
    : `Ends ${endDayText(end, isAtBest, today)}`
}

const startText = ({ startOn, finishedOn }: Project, today: Day): string => {
  if (finishedOn !== null) {
    return 'Delivered'
  }
  return startOn === null
    ? 'No start date yet'
    : `${startOn <= today ? 'Started' : 'Starts'} ${formatDay(startOn, today)}`
}

const stateText = (item: Item, relation: Relation, workspace: Workspace): string => {
  if (item.isIssue) {
    return STATUS_LABELS[currentStatus(item.of)]
  }
  return relation === 'blocked-by'
    ? endText(item.planned, workspace)
    : startText(item.of, workspace.today)
}

/** What the dates of the two projects say about it, when one blocks the other. */
const problemText = ({ one, other, relation }: Link, workspace: Workspace): string => {
  if (!isAboutWaiting(relation) || one.isIssue || other.isIssue) {
    return ''
  }
  const [blocked, by] = relation === 'blocked-by' ? [one, other] : [other, one]
  const { planned } = blocked
  const { project } = planned
  const next = {
    ...planned,
    project: { ...project, blockedByIds: [...project.blockedByIds, by.id] },
  }
  const projects = workspace.projects.map((each) => (each.project.id === blocked.id ? next : each))
  const wait = waitProblem(next, { ...workspace, projects })
  if (wait?.on.project.id !== by.id) {
    return ''
  }
  if (wait.problem === 'no-end') {
    return ` “${by.of.title}” has no end date yet.`
  }
  const [who, that] = relation === 'blocked-by' ? ['It', 'that'] : ['That one', 'this one']
  return ` ${who} ${waitText(wait, workspace.today, that)}.`
}

/** A comment in the tracker says it, and that can be on screen too. */
const setOriginal = async (
  { tracker }: Workspace,
  id: string,
  otherId: string | null,
): Promise<void> => {
  await tracker.setDuplicateOf(id, otherId)
  void reload()
}

const save = (link: Link, isNow: boolean, workspace: Workspace): void => {
  const { one, other, relation } = link
  const { tracker, run } = workspace
  const change = async (isOn: boolean): Promise<void> => {
    switch (relation) {
      case 'blocked-by': {
        return tracker.setBlockedBy(one.id, other.id, isOn)
      }
      case 'blocks': {
        return tracker.setBlockedBy(other.id, one.id, isOn)
      }
      case 'relates-to': {
        return tracker.setRelated(one.id, other.id, isOn)
      }
      case 'duplicate-of': {
        return setOriginal(workspace, one.id, isOn ? other.id : null)
      }
      case 'duplicated-by': {
        return setOriginal(workspace, other.id, isOn ? one.id : null)
      }
    }
  }
  /** Shows at once. The other end of a link follows once it is saved. */
  const expected = (isOn: boolean): { id: string } & Partial<Issue & Project> => {
    const isFromOther = relation === 'blocks' || relation === 'duplicated-by'
    const [at, id] = isFromOther ? [other, one.id] : [one, other.id]
    if (isAboutWaiting(relation)) {
      return { id: at.id, blockedByIds: withRelation(at.of.blockedByIds, id, isOn) }
    }
    return relation === 'relates-to'
      ? { id: at.id, relatedIds: withRelation(at.of.relatedIds, id, isOn) }
      : { id: at.id, duplicateOfId: isOn ? id : null }
  }
  const [now, before] = VERBS[relation]
  const problem = isNow ? problemText(link, workspace) : ''
  void run(async () => change(isNow), {
    notice: {
      text: `“${one.of.title}” ${isNow ? now : before} “${other.of.title}”.${problem}`,
      undo: async () => run(async () => change(!isNow), { expected: expected(!isNow) }),
    },
    expected: expected(isNow),
  })
}

const isOver = (item: Item): boolean =>
  item.isIssue ? currentStatus(item.of) === 'done' : item.of.finishedOn !== null

/** What is over holds nothing up, and nothing can hold it up. And a duplicate has one original. */
const relationsFor = (one: Item): Relation[] =>
  RELATIONS.filter((each) =>
    each === 'duplicate-of' ? one.of.duplicateOfId === null : !isOver(one) || !isAboutWaiting(each),
  )

const hrefOf = ({ id, isIssue }: Item): string => (isIssue ? issueHref(id) : projectHref(id))

/** An issue can be above the page of its project, which has the same field. */
const fieldOf = ({ isIssue }: Item): string => (isIssue ? 'relation' : 'project-relation')

/** In the same project, or both in none. For a project, in the same period. */
const isNear = (one: Item, { planned }: Item): boolean =>
  one.isIssue
    ? planned?.project.id === one.planned?.project.id
    : (planned?.period ?? null) !== null && planned?.period?.id === one.planned.period?.id

/** A guess at what someone is looking for. Projects are by priority already. */
const byNewest = (first: Item, second: Item): number =>
  first.isIssue && second.isIssue ? second.of.createdAt.localeCompare(first.of.createdAt) : 0

/** Those to choose from: what is still open first, and what is close to it before the rest. */
const offeredFor = (one: Item, relation: Relation, workspace: Workspace): Item[] => {
  const all = itemsOf(workspace)
  const byId = new Map(all.map((each) => [each.id, each.of]))
  const place = (each: Item): number => (isOver(each) ? 2 : 0) + (isNear(one, each) ? 0 : 1)
  return all
    .filter(
      (each) =>
        each.isIssue === one.isIssue &&
        canRelate(one.of, each.of, relation, byId) &&
        (!isAboutWaiting(relation) || !isOver(each)),
    )
    .toSorted(byFirstDifference((first, second) => place(first) - place(second), byNewest))
}

const AddRelation = ({
  one,
  workspace,
  onDone,
}: {
  one: Item
  workspace: Workspace
  onDone: () => void
}): ReactElement => {
  const relations = relationsFor(one)
  const [chosen, setChosen] = useState<Relation>('blocked-by')
  // It can be finished in the meantime.
  const relation = relations.includes(chosen) ? chosen : 'relates-to'
  const offered = offeredFor(one, relation, workspace)
  const what = one.isIssue ? 'issue' : 'project'
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // It can start below the edge of a phone.
    ref.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <div ref={ref} className="new-relation">
      <Field label="Relation">
        <select
          name={fieldOf(one)}
          value={relation}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') {
              return
            }

            // In a window, it would close that too.
            event.preventDefault()
            onDone()
          }}
          onChange={(event) => {
            setChosen(RELATIONS.find((each) => each === event.target.value) ?? relation)
          }}
        >
          {relations.map((each) => (
            <option key={each} value={each}>
              {LABELS[each]}
            </option>
          ))}
        </select>
      </Field>
      <small className="hint">
        {HINTS[what][relation]}
        {relation.startsWith('duplicate') &&
          ` ${workspace.tracker.name} gets a comment that says so.`}
      </small>
      {offered.length === 0 ? (
        <p>There is no other {what} to choose.</p>
      ) : (
        <Finder
          label={one.isIssue ? 'Issue' : 'Project'}
          name="related"
          placeholder="Title, number, or link"
          things={one.isIssue ? 'Issues' : 'Projects'}
          suggested={offered}
          onCancel={onDone}
          findHere={(text) => {
            // The link of its page here, which starts with the address of this tool.
            const linked = offered.find((each) => text.trim().endsWith(hrefOf(each)))
            return linked ? [linked] : matchesOf(offered, text, ({ of }) => of)
          }}
          show={(each) => ({
            name: each.of.title,
            detail: [
              each.of.key,
              stateText(each, relation, workspace),
              ...(one.isIssue && !isNear(one, each)
                ? [each.planned?.project.title ?? SUPPORT]
                : []),
            ].join(' · '),
          })}
          countText={(count) => plural(count, what)}
          nobodyText={(text) =>
            `No ${what} to choose matches “${text}”. The list has only ${what}s in this tool, without those that ${LEFT_OUT[relation]}.`
          }
          onAdd={(other) => {
            save({ one, other, relation }, true, workspace)
            onDone()
          }}
        />
      )}
    </div>
  )
}

export const Relations = ({
  of,
  workspace,
}: {
  of: Issue | Project
  workspace: Workspace
}): ReactElement | null => {
  const [isAdding, setIsAdding] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const items = itemsOf(workspace)
  const one = items.find(({ id }) => id === of.id)
  if (!one) {
    return null
  }
  const known = new Set(items.map(({ id }) => id))
  const unknown = new Set([...of.blockedByIds, ...of.relatedIds].filter((id) => !known.has(id)))
    .size
  const isOriginalGone = of.duplicateOfId !== null && !known.has(of.duplicateOfId)
  const shown = RELATIONS.map((relation) => ({
    relation,
    others: items.filter((each) => isRelated(of, each.of, relation)),
  })).filter(({ others }) => others.length > 0)
  const more = isOriginalGone || shown.length > 0 ? ' more' : ''
  const removeButton = (name: string, relation: Relation, remove: () => void): ReactElement => (
    <button
      type="button"
      className="quiet"
      aria-label={`Remove ${name} from “${LABELS[relation]}”`}
      title="Remove"
      onClick={() => {
        remove()
        // With the form open, that button is the one that closes it.
        focusSoon(isAdding ? fieldOf(one) : () => buttonRef.current)
      }}
    >
      <Icon lines="M6 6l12 12M18 6 6 18" />
    </button>
  )
  return (
    <section className="texts relations">
      <div className="issue-heading">
        <h2>Relations</h2>
        <button
          ref={buttonRef}
          type="button"
          className="quiet"
          onClick={() => {
            setIsAdding(!isAdding)
            if (!isAdding) {
              focusSoon(fieldOf(one))
            }
          }}
        >
          {isAdding ? 'Cancel' : 'Add relation'}
        </button>
      </div>
      {isAdding && (
        <AddRelation
          one={one}
          workspace={workspace}
          onDone={() => {
            setIsAdding(false)
            focusSoon(() => buttonRef.current)
          }}
        />
      )}
      {shown.map(({ relation, others }) => (
        <div key={relation} role="group" aria-label={LABELS[relation]}>
          <small>{LABELS[relation]}</small>
          <ul>
            {others.map((other) => (
              <li key={other.id}>
                <a href={hrefOf(other)}>{other.of.title}</a>
                <small>
                  {other.isIssue && `${other.of.key} · `}
                  {stateText(other, relation, workspace)}
                </small>
                {removeButton(`“${other.of.title}”`, relation, () => {
                  save({ one, other, relation }, false, workspace)
                })}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {/* Only this tool has it, so nobody can remove it in the tracker. */}
      {isOriginalGone && (
        <div role="group" aria-label={LABELS['duplicate-of']}>
          <small>{LABELS['duplicate-of']}</small>
          <ul>
            <li>
              <span>The original</span>
              <small>Not in this tool anymore</small>
              {removeButton('the original', 'duplicate-of', () => {
                void workspace.run(async () => setOriginal(workspace, of.id, null), {
                  notice: { text: `“${of.title}” is no longer a duplicate.` },
                  expected: { id: of.id, duplicateOfId: null },
                })
              })}
            </li>
          </ul>
        </div>
      )}
      {unknown > 0 && (
        <small>
          {unknown === 1 ? `One${more} is` : `${unknown}${more} are`} not in this tool.
          {of.url !== null && (
            <>
              {' '}
              <a href={of.url} {...tabFor(of.url)}>
                See {unknown === 1 ? 'it' : 'them'} in {workspace.tracker.name}
              </a>
            </>
          )}
        </small>
      )}
    </section>
  )
}
