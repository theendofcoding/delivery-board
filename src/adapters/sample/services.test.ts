import { describe, expect, it } from 'vitest'
import { addDays, dayOf } from '../../core/day.ts'
import { currentStatus, type Member, planProjects, type Turn } from '../../core/model.ts'
import { allPeriods } from '../../core/periods.ts'
import { suggestSchedule } from '../../core/schedule.ts'
import { signalsFor } from '../../core/signals.ts'
import { findGaps } from '../../core/staffing.ts'
import { defaultMember } from '../../core/team.ts'
import type { Services } from '../../ports.ts'
import { createSampleServices } from './services.ts'

const TODAY = '2026-03-31'
const setUp = (): Services => createSampleServices(() => TODAY)

describe('sample data', () => {
  it('shows projects that need attention, and work to schedule', async () => {
    const { tracker, planStore } = setUp()
    const plan = await planStore.load()
    const { periods } = allPeriods(plan.teams, plan.periods, TODAY)
    const projects = planProjects(await tracker.load(), { ...plan, periods })
    const whole = { projects, periods, today: TODAY }

    const signals = projects.flatMap((one) =>
      signalsFor(one, whole).map(({ kind }) => `${one.project.title}: ${kind}`),
    )
    expect(signals).toMatchInlineSnapshot(`
      [
        "Security audit export: likely-late",
        "Security audit export: scope-grew",
        "Security audit export: blocked",
        "Search that forgives typos: stalled",
      ]
    `)

    const [current] = periods
    if (!current) {
      throw new Error('No period in the sample data')
    }
    const { turns, placed, unplaced } = suggestSchedule(current, whole)
    expect(turns.every(({ missing }) => missing === 0)).toBe(true)
    expect([turns.length, placed.length, unplaced.length]).toStrictEqual([3, 2, 1])

    const free = current.team.members.filter(
      ({ personId }) => findGaps(personId, current, whole)[0]?.from === TODAY,
    )
    expect(free).toHaveLength(1)
  })

  it('shows the project that grew on every day of the week', async () => {
    for (let days = 0; days < 7; days += 1) {
      const today = addDays(TODAY, days)
      const { tracker, planStore } = createSampleServices(() => today)
      const plan = await planStore.load()
      const { periods } = allPeriods(plan.teams, plan.periods, today)
      const projects = planProjects(await tracker.load(), { ...plan, periods })
      const audit = projects.find(({ project }) => project.title === 'Security audit export')
      const kinds = audit && signalsFor(audit, { projects, periods, today }).map(({ kind }) => kind)
      expect(kinds).toStrictEqual(['likely-late', 'scope-grew', 'blocked'])
    }
  })

  it('has no issue history before the issue was created, or in the future', async () => {
    const { tracker } = setUp()
    const { issues } = await tracker.load()
    for (const issue of issues) {
      const { comments } = await tracker.loadDetails(issue.id, 100)
      const days = [
        ...issue.statusChanges.map(({ on }) => on),
        ...comments.map(({ at }) => dayOf(new Date(at))),
      ]
      expect(days.every((day) => day >= issue.createdOn && day <= TODAY)).toBe(true)
    }
  })
})

describe('sample tracker', () => {
  it('moves, edits, and comments', async () => {
    const { tracker } = setUp()
    const id = (await tracker.load()).issues.at(-1)?.id ?? ''
    await tracker.moveIssue(id, 'in-review')
    await tracker.updateIssue(id, { title: 'New title' })
    await tracker.addComment(id, 'Hello')

    const issue = (await tracker.load()).issues.find((one) => one.id === id)
    expect(issue && currentStatus(issue)).toBe('in-review')
    expect(issue?.title).toBe('New title')
    const { comments } = await tracker.loadDetails(id, 100)
    expect(comments).toMatchObject([{ text: 'Hello', isMine: true, canCheck: true }])
    await tracker.updateComment(id, comments[0]?.id ?? '', 'Hello again')
    expect((await tracker.loadDetails(id, 100)).comments).toMatchObject([{ text: 'Hello again' }])
  })
})

describe('sample tracker, for a project', () => {
  it('leaves out a canceled one with its issues, and brings it back', async () => {
    const { tracker } = setUp()
    const before = await tracker.load()
    const id = before.projects[0]?.id ?? ''
    await tracker.cancel(id)
    const { projects, issues } = await tracker.load()
    expect(projects.some((one) => one.id === id)).toBe(false)
    expect(issues.some(({ projectId }) => projectId === id)).toBe(false)
    await tracker.restore(id)
    expect(await tracker.load()).toStrictEqual(before)
  })
})

describe('sample plan store', () => {
  it('adds, changes, and removes one person without touching the others', async () => {
    const { planStore } = setUp()
    const members = async (): Promise<Member[]> => (await planStore.load()).teams[0]?.members ?? []
    const before = await members()

    await planStore.saveMember('core', 'new', {})
    await planStore.saveMember('core', 'new', { projectsAtOnce: 4 })
    expect(await members()).toStrictEqual([
      ...before,
      { ...defaultMember('new'), projectsAtOnce: 4 },
    ])

    await planStore.removeMember('core', 'new')
    expect(await members()).toStrictEqual(before)
  })

  it('keeps the first of two periods with the same id', async () => {
    const { planStore } = setUp()
    const [first] = (await planStore.load()).periods
    if (!first) {
      throw new Error('No period')
    }
    await planStore.createPeriod({ ...first, name: 'Again', turns: [] })
    expect((await planStore.load()).periods.filter(({ id }) => id === first.id)).toStrictEqual([
      first,
    ])
  })

  it('keeps one version of each turn, oldest first', async () => {
    const { planStore } = setUp()
    const turns = async (): Promise<Turn[] | undefined> =>
      (await planStore.load()).periods[1]?.turns
    const later = { from: '2026-06-01', to: '2026-06-14', personIds: ['a'] }
    const sooner = { from: '2026-05-18', to: '2026-05-31', personIds: ['b'] }
    await planStore.saveTurn('core-8', later)
    await planStore.saveTurn('core-8', sooner)
    await planStore.saveTurn('core-8', { ...later, personIds: ['c'] })
    expect(await turns()).toStrictEqual([sooner, { ...later, personIds: ['c'] }])
  })

  it('puts a person on a project once, and takes them off', async () => {
    const { planStore } = setUp()
    const people = async (): Promise<string[] | undefined> =>
      (await planStore.load()).plans.find((plan) => plan.projectId === 'NEW-1')?.personIds
    await planStore.setWorksOn('NEW-1', 'a', true)
    await planStore.setWorksOn('NEW-1', 'a', true)
    await planStore.setWorksOn('NEW-1', 'b', true)
    expect(await people()).toStrictEqual(['a', 'b'])
    await planStore.setWorksOn('NEW-1', 'a', false)
    expect(await people()).toStrictEqual(['b'])
  })
})
