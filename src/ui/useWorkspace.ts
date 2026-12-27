import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Day } from '../core/day.ts'
import {
  planProjects,
  type Project,
  type ProjectPlan,
  type Period,
  type Person,
  type PlannedProject,
  type Source,
  type StoredPeriod,
  type Team,
  type Issue,
} from '../core/model.ts'
import { allPeriods } from '../core/periods.ts'
import { hasDrafts } from './drafts.ts'
import { Refusal, type PlanStore, type Services, type SourceStore, type Tracker } from '../ports.ts'

/** Of something that is being canceled or deleted, and that no screen shows anymore. */
type Leaving = { isGone?: boolean }

type Data = {
  projects: (Project & Leaving)[]
  issues: (Issue & Leaving)[]
  people: Person[]
  sources: Source[]
  /** For someone who wants one of them back. */
  removed: Source[]
  /** Everyone who was ever added to a team. */
  added: Person[]
  teams: Team[]
  periods: StoredPeriod[]
  /** Also of projects that are not on the screen, because their source was removed. */
  plans: ProjectPlan[]
  today: Day
}

const ONE_MINUTE = 60_000

export type Notice = {
  text: string
  undo?: () => Promise<unknown>
  /** Until someone closes it or changes something else, for what a whole team looks at first. */
  stays?: true
  /** Where to go from here, and the name of the field to start in. */
  link?: { text: string; href: string; field?: string }
}

/** Of an issue, or of the project with this id. */
export type Expected = Pick<Issue, 'id'> & Partial<Issue & Project> & Leaving

/** Everything the screens show, and the way to change it. */
export type Workspace = Omit<Data, 'projects' | 'issues' | 'periods' | 'people' | 'added'> & {
  projects: PlannedProject[]
  /** Everyone who has work in the tracker, or is on a team. */
  people: Person[]
  /** Each team's own ones, oldest first. */
  periods: Period[]
  /** Whether anything was saved in a period. Until then, its dates follow from the one before. */
  isUsed: (period: Period) => boolean
  nameOf: (personId: string) => string
  tracker: Tracker
  sourceStore: SourceStore
  planStore: PlanStore
  /**
   * Saves a change, then reloads. Changes run one at a time. Resolves to whether it was saved. A
   * notice can be made from what the change returns, such as a new issue. `expected` shows an issue
   * or a project as it will be, and the notice with it, for what should not wait for a slow tracker.
   */
  run: <Result>(
    change: () => Promise<Result>,
    notice?: Notice | ((result: Result) => Notice),
    expected?: Expected,
  ) => Promise<boolean>
}

/**
 * Stores a period right before something is saved in it for the first time. The ones before it are
 * stored too: the next ones follow from the last one, so they would be gone.
 */
const storingPeriods = (store: PlanStore, unused: readonly StoredPeriod[]): PlanStore => {
  const keep = async (periodId: string | null | undefined) => {
    const period = unused.find(({ id }) => id === periodId)
    if (!period) return
    const upTo = unused.filter(
      ({ teamId, startOn }) => teamId === period.teamId && startOn <= period.startOn,
    )
    for (const one of upTo) await store.createPeriod(one)
  }
  // One by one, because an adapter can be a class, and copying one leaves its methods behind.
  return {
    load: () => store.load(),
    createTeam: (...args) => store.createTeam(...args),
    updateTeam: (...args) => store.updateTeam(...args),
    addMember: (...args) => store.addMember(...args),
    saveMember: (...args) => store.saveMember(...args),
    removeMember: (...args) => store.removeMember(...args),
    createPeriod: (...args) => store.createPeriod(...args),
    setWorksOn: (...args) => store.setWorksOn(...args),
    updatePeriod: async (id, fields) => {
      await keep(id)
      await store.updatePeriod(id, fields)
    },
    saveTurn: async (periodId, turn) => {
      await keep(periodId)
      await store.saveTurn(periodId, turn)
    },
    updatePlan: async (projectId, fields) => {
      await keep(fields.periodId)
      await store.updatePlan(projectId, fields)
    },
  }
}

/**
 * Knows whether a change went to the tracker since it was read. So a slow one is only read again
 * when it has to be.
 */
const watchTracker = (tracker: Tracker, sources: SourceStore) => {
  let isChanged = false
  const change = <Args extends unknown[], Result>(save: (...args: Args) => Promise<Result>) => {
    return (...args: Args): Promise<Result> => {
      isChanged = true
      return save(...args)
    }
  }
  // One by one, for the same reason as above.
  const watched: Tracker = {
    name: tracker.name,
    logo: tracker.logo,
    findPeopleBy: tracker.findPeopleBy,
    load: () => tracker.load(),
    profileOf: (handle) => tracker.profileOf(handle),
    findPeople: (text) => tracker.findPeople(text),
    loadDetails: (...args) => tracker.loadDetails(...args),
    createProject: change((...args) => tracker.createProject(...args)),
    updateProject: change((...args) => tracker.updateProject(...args)),
    setWaitsFor: change((...args) => tracker.setWaitsFor(...args)),
    createIssue: change((...args) => tracker.createIssue(...args)),
    updateIssue: change((...args) => tracker.updateIssue(...args)),
    moveIssue: change((...args) => tracker.moveIssue(...args)),
    cancel: change((...args) => tracker.cancel(...args)),
    restore: change((...args) => tracker.restore(...args)),
    remove: change((...args) => tracker.remove(...args)),
    addComment: change((...args) => tracker.addComment(...args)),
    updateComment: change((...args) => tracker.updateComment(...args)),
  }
  const { one, many, howItWorks, findBy, whenItFails } = sources
  const watchedSources: SourceStore = {
    one,
    many,
    howItWorks,
    findBy,
    whenItFails,
    sourceIdOf: (id) => sources.sourceIdOf(id),
    find: (text) => sources.find(text),
    add: change((...args) => sources.add(...args)),
    remove: change((...args) => sources.remove(...args)),
    loadRemoved: () => sources.loadRemoved(),
  }
  return {
    watched,
    watchedSources,
    isChanged: () => isChanged,
    startOver: () => {
      isChanged = false
    },
  }
}

export const useWorkspace = ({ tracker, sources, planStore, today }: Services) => {
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  /** How many changes are not saved yet. Loading then would show them undone for a moment. */
  const unsavedRef = useRef(0)
  const lastRunRef = useRef(0)
  /** What the tracker said last, for a change that turns out not to be saved. */
  const loadedRef = useRef<Data | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  const { watched, watchedSources, isChanged, startOver } = useMemo(
    () => watchTracker(tracker, sources),
    [tracker, sources],
  )
  /** `known` is what the tracker said last, when only the plan can be different now. */
  const fetchData = useCallback(
    async (known: Data | null = null): Promise<Data> => {
      const [{ projects, issues, people, sources: chosen }, plan, removed] = await Promise.all([
        known ?? tracker.load(),
        planStore.load(),
        sources.loadRemoved(),
      ])
      if (!known) startOver()
      const work = { projects, issues, people, sources: chosen, removed }
      loadedRef.current = { ...plan, ...work, added: plan.people, today: today() }
      return loadedRef.current
    },
    [tracker, sources, planStore, today, startOver],
  )

  useEffect(() => {
    const start = () =>
      fetchData().then(
        (next) => {
          setData((now) => (now && unsavedRef.current > 0 ? now : next))
        },
        (reason: unknown) => {
          console.error(reason)
          setFailed(true)
        },
      )
    queueRef.current = queueRef.current.then(start)
  }, [fetchData])

  // A tab can stay open overnight, and must not save yesterday as the day something happened.
  useEffect(() => {
    const refresh = async () => {
      if (unsavedRef.current > 0) return
      const next = await fetchData()
      if (unsavedRef.current > 0) return
      setData((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))
    }
    // What others changed shows within a minute, and right away for someone who comes back.
    const look = () => {
      setData((now) => (now && now.today !== today() ? { ...now, today: today() } : now))
      if (document.visibilityState === 'hidden') return
      // It tries again in a minute.
      queueRef.current = queueRef.current.then(refresh).catch(console.error)
    }
    const stay = (event: BeforeUnloadEvent) => {
      if (unsavedRef.current > 0 || hasDrafts()) event.preventDefault()
    }
    window.addEventListener('beforeunload', stay)
    const timer = setInterval(look, ONE_MINUTE)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('beforeunload', stay)
      document.removeEventListener('visibilitychange', look)
    }
  }, [today, fetchData])

  const run = useCallback(
    <Result>(
      change: () => Promise<Result>,
      next?: Notice | ((result: Result) => Notice),
      expected?: Expected,
    ): Promise<boolean> => {
      unsavedRef.current += 1
      lastRunRef.current += 1
      const thisRun = lastRunRef.current
      const show = (fields: (Partial<Issue & Project> & Leaving) | undefined) => {
        const change = <One extends Issue | Project>(one: One): One =>
          one.id === expected?.id ? { ...one, ...fields } : one
        setData(
          (now) =>
            now && {
              ...now,
              projects: now.projects.map(change),
              issues: now.issues.map(change),
            },
        )
      }
      if (expected) show(expected)
      // What shows at once can be undone at once. And the undo of the change before this one would
      // now undo the wrong thing.
      const isShown = expected !== undefined && typeof next !== 'function'
      setNotice(isShown ? (next ?? null) : null)
      const save = async () => {
        let saved = true
        let said: Notice | null = null
        try {
          const result = await change()
          said = typeof next === 'function' ? next(result) : (next ?? null)
        } catch (reason) {
          console.error(reason)
          saved = false
          if (expected) {
            const { issues = [], projects = [] } = loadedRef.current ?? {}
            const before = [...issues, ...projects].find(({ id }) => id === expected.id)
            show({ isGone: false, ...before })
          }
          const { message: text, link } =
            reason instanceof Refusal
              ? reason
              : { message: 'That change could not be saved. Try again.', link: undefined }
          setNotice({ text, ...(link && { link }), stays: true })
        }
        unsavedRef.current -= 1
        // Also after a failure: a change made of several saves may have saved some of them.
        try {
          const isPlanOnly = saved && !isChanged()
          const latest = await fetchData(isPlanOnly ? loadedRef.current : null)
          // Someone can have moved the next card by now.
          if (unsavedRef.current === 0) setData(latest)
          // Together with what it is about. The message of a newer change stays, with its undo. So
          // does one about a change before this one that could not be saved.
          if (saved && !isShown && thisRun === lastRunRef.current)
            setNotice((now) => (now?.stays ? now : said))
        } catch (reason) {
          console.error(reason)
          // What was not saved matters more, and the screen has said that by now.
          if (saved)
            setNotice((now) =>
              now?.stays
                ? now
                : {
                    text: 'Saved, but the latest plan could not be loaded. Reload the page.',
                    stays: true,
                  },
            )
        }
        return saved
      }
      const result = queueRef.current.then(save)
      queueRef.current = result
      return result
    },
    [fetchData, isChanged],
  )

  const workspace = useMemo((): Workspace | null => {
    if (!data) return null
    const { teams } = data
    const isMember = ({ id }: Person) =>
      teams.some(({ members }) => members.some(({ personId }) => personId === id))
    // The tracker has the latest name.
    const isNew = ({ id }: Person) => data.people.every((one) => one.id !== id)
    const added = data.added.filter(isNew)
    const named = [...data.people, ...added]
    const { periods, unused } = allPeriods(teams, data.periods, data.today)
    return {
      people: [...data.people, ...added.filter(isMember)],
      teams,
      sources: data.sources,
      removed: data.removed,
      plans: data.plans,
      periods,
      isUsed: ({ id }) => data.periods.some((one) => one.id === id),
      projects: planProjects(
        {
          projects: data.projects.filter(({ isGone }) => !isGone),
          issues: data.issues.filter(({ isGone }) => !isGone),
        },
        { ...data, periods },
      ),
      nameOf: (personId) => named.find((one) => one.id === personId)?.name ?? 'Unknown person',
      tracker: watched,
      sourceStore: watchedSources,
      planStore: storingPeriods(planStore, unused),
      today: data.today,
      run,
    }
  }, [data, watched, watchedSources, planStore, run])

  // An undo can change something that is not on screen, so it says that it worked.
  const shown = useMemo((): Notice | null => {
    const undo = notice?.undo
    if (!undo) return notice
    const undoAndSay = async () => {
      await undo()
      setNotice((now) => now ?? { text: 'Undone.' })
    }
    return { ...notice, undo: undoAndSay }
  }, [notice])
  const dismiss = useCallback(() => {
    setNotice(null)
  }, [])
  return { workspace, failed, notice: shown, dismiss }
}
