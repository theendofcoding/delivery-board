import { dayOf, type Day } from '../../core/day.ts'
import { plain, type Project, type Issue } from '../../core/model.ts'
import type { Services, SourceStore, Tracker } from '../../ports.ts'
import { GITHUB } from '../github/logo.ts'
import { changeOne } from '../lists.ts'
import { createPlanStore } from '../planStore.ts'
import { createSampleData, namesFor, sourceIdOf, PEOPLE, SOURCES } from './data.ts'

/** Turns an error into a rejected promise, which is how a real tracker says no. */
const saving = <T>(save: () => T): Promise<T> =>
  new Promise((resolve) => {
    resolve(save())
  })

/** Sample data kept in memory. Reloading the page starts over. */
export const createSampleServices = (today: () => Day = () => dayOf(new Date())): Services => {
  const data = createSampleData(today())
  const me = PEOPLE[0] ?? { name: 'You', handle: null }
  /** Everyone who was ever on a team. */
  let added = PEOPLE.filter(({ id }) =>
    data.teams.some(({ members }) => members.some(({ personId }) => personId === id)),
  )
  let nextNumber = 900

  let sources = SOURCES.slice(0, 2)
  let removed: string[] = []
  /** Of projects and issues. */
  let canceled: string[] = []

  const changeIssue = (id: string, fields: (issue: Issue) => Partial<Issue>): void => {
    data.issues = changeOne(data.issues, (one) => one.id === id, fields)
  }

  const tracker: Tracker = {
    ...GITHUB,
    load: () => {
      const projects = data.projects.filter(
        (one) => sources.some(({ id }) => id === one.sourceId) && !canceled.includes(one.id),
      )
      const issues = data.issues.filter(
        (one) => projects.some(({ id }) => id === one.projectId) && !canceled.includes(one.id),
      )
      const busy = new Set([
        ...projects.map(({ ownerId }) => ownerId),
        ...issues.map(({ assigneeId }) => assigneeId),
      ])
      return Promise.resolve({
        projects,
        issues,
        people: PEOPLE.filter(({ id }) => busy.has(id)),
        sources,
      })
    },
    findPeopleBy: 'Name or GitHub username',
    // They only exist here.
    profileOf: () => ({ url: null, imageUrl: null }),
    findPeople: (text) => {
      const words = plain(text).split(' ')
      return Promise.resolve(
        PEOPLE.filter(({ name, handle }) => {
          const own = [...plain(name).split(' '), handle ?? '']
          return words.every((word) => own.some((one) => one.startsWith(word)))
        }),
      )
    },
    createProject: (sourceId, fields) =>
      saving(() => {
        const names = namesFor(sourceId, nextNumber++)
        const project: Project = {
          ...names,
          url: null,
          sourceId,
          description: '',
          canDelete: true,
          waitsForIds: [],
          ...fields,
        }
        data.projects = [...data.projects, project]
        return project
      }),
    updateProject: (id, fields) =>
      saving(() => {
        data.projects = changeOne(
          data.projects,
          (one) => one.id === id,
          () => fields,
        )
      }),
    setWaitsFor: (id, otherId, isWaiting) =>
      saving(() => {
        data.projects = changeOne(
          data.projects,
          (one) => one.id === id,
          ({ waitsForIds }) => {
            const others = waitsForIds.filter((one) => one !== otherId)
            return { waitsForIds: isWaiting ? [...others, otherId] : others }
          },
        )
      }),
    createIssue: (projectId, { title, assigneeId, sourceId }) =>
      saving(() => {
        const issue: Issue = {
          ...namesFor(sourceId, nextNumber++),
          url: null,
          projectId,
          title,
          assigneeId,
          description: '',
          canDelete: true,
          createdOn: today(),
          createdAt: new Date().toISOString(),
          statusChanges: [],
        }
        data.issues = [...data.issues, issue]
        return issue
      }),
    updateIssue: (id, fields) =>
      saving(() => {
        changeIssue(id, () => fields)
      }),
    moveIssue: (id, to) =>
      saving(() => {
        changeIssue(id, ({ statusChanges }) => ({
          statusChanges: [...statusChanges, { on: today(), to }],
        }))
      }),
    cancel: (id) =>
      saving(() => {
        canceled = [...canceled, id]
      }),
    restore: (id) =>
      saving(() => {
        canceled = canceled.filter((one) => one !== id)
      }),
    remove: (id) =>
      saving(() => {
        data.projects = data.projects.filter((one) => one.id !== id)
        data.issues = data.issues.filter((one) => one.id !== id)
      }),
    loadDetails: (id, count) => {
      const all = data.comments[id] ?? []
      return Promise.resolve({
        comments: all.slice(-count),
        older: Math.max(all.length - count, 0),
        imageUrls: {},
        tagged: PEOPLE.flatMap(({ handle }) => handle ?? []),
      })
    },
    addComment: (id, text) =>
      saving(() => {
        const comment = {
          id: crypto.randomUUID(),
          author: me.name,
          authorHandle: me.handle,
          isMine: true,
          canCheck: true,
          at: new Date().toISOString(),
          text,
        }
        data.comments[id] = [...(data.comments[id] ?? []), comment]
      }),
    updateComment: (id, commentId, text) =>
      saving(() => {
        data.comments[id] = changeOne(
          data.comments[id] ?? [],
          (one) => one.id === commentId,
          () => ({ text }),
        )
      }),
  }

  const sourceStore: SourceStore = {
    one: 'repository',
    many: 'repositories',
    howItWorks:
      'With GitHub, an issue with the label “project” is a project here. Its sub-issues are its issues, in any repository.',
    findBy: 'Name',
    whenItFails: 'The search did not work.',
    sourceIdOf,
    find: (text) => Promise.resolve(SOURCES.filter(({ name }) => name.includes(plain(text)))),
    add: (source) =>
      saving(() => {
        if (sources.every(({ id }) => id !== source.id))
          sources = SOURCES.filter(
            ({ id }) => id === source.id || sources.some((one) => one.id === id),
          )
      }),
    remove: (id) =>
      saving(() => {
        sources = sources.filter((one) => one.id !== id)
        removed = [...removed, id]
      }),
    loadRemoved: () =>
      Promise.resolve(
        SOURCES.filter(({ id }) => removed.includes(id) && sources.every((one) => one.id !== id)),
      ),
  }

  const planStore = createPlanStore({
    load: () => {
      const { teams, periods, plans } = data
      return Promise.resolve({ teams, people: added, periods, plans })
    },
    update: (change) =>
      saving(() => {
        const { people = added, ...rest } = change({ ...data, people: added })
        added = people
        Object.assign(data, rest)
      }),
  })

  return { tracker, sources: sourceStore, planStore, today }
}
