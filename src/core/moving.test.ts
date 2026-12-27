import { describe, expect, it } from 'vitest'
import type { Project, ProjectPlan, Period, PlannedProject } from './model.ts'
import { moveProject, placeToDragFrom, workdaysMoved, type Move } from './moving.ts'
import { defaultMember } from './team.ts'
import { inDays, period, planned, TODAY, wholePlan } from './testing.ts'

/** Today is a Monday, so day 7 is the next one, and days 5 and 6 are a weekend. */
const move = (one: PlannedProject, change: Partial<Move>, own: Period = period()) => {
  const whole = wholePlan(own, [one])
  const [project] = whole.projects
  if (!project) throw new Error('No project')
  const { startOn, dueOn } = project.project
  const shown = placeToDragFrom(project, whole) ?? {
    from: startOn ?? TODAY,
    to: dueOn ?? own.endOn,
  }
  return moveProject(project, shown, { part: 'bar', days: 0, ...change }, whole)
}
const dates = (one: PlannedProject, change: Partial<Move>, own?: Period) => {
  const { startOn, dueOn } = move(one, change, own).to
  return [startOn, dueOn]
}
/** Monday to Friday of the next week. */
const nextWeek = (project: Partial<Project> = {}, plan: Partial<ProjectPlan> = {}) =>
  planned({ startOn: inDays(7), dueOn: inDays(11), ...project }, plan)

describe('moving a bar', () => {
  it('moves both dates, and keeps the number of working days', () => {
    expect(dates(nextWeek(), { days: 7 })).toEqual([inDays(14), inDays(18)])
    expect(dates(nextWeek(), { days: 2 })).toEqual([inDays(9), inDays(15)])
  })

  it('skips the weekend in the direction of the move', () => {
    expect(dates(nextWeek(), { days: 5 })).toEqual([inDays(14), inDays(18)])
    expect(dates(nextWeek(), { days: -1 })).toEqual([inDays(4), inDays(10)])
  })

  it('moves work that has started, and can say that it started earlier', () => {
    const started = planned({ startOn: inDays(-7), dueOn: inDays(4) })
    expect(dates(started, { days: 14 })).toEqual([inDays(7), inDays(18)])
    expect(dates(started, { days: -7 })).toEqual([inDays(-14), inDays(-3)])
    expect(dates(nextWeek(), { days: -14 })).toEqual([inDays(-7), inDays(-3)])
  })

  it('counts from the real end of an overdue project, which is shown up to today', () => {
    const overdue = planned({ startOn: inDays(-14), dueOn: inDays(-10) })
    const whole = wholePlan(period({ startOn: inDays(-28) }), [overdue])
    const [project] = whole.projects
    if (!project) throw new Error('No project')
    const shown = { from: inDays(-14), to: TODAY }
    const after = (part: Move['part'], days: number) => {
      const { startOn, dueOn } = moveProject(project, shown, { part, days }, whole).to
      return [startOn, dueOn]
    }
    expect(after('bar', -7)).toEqual([inDays(-21), inDays(-17)])
    expect(after('start', 7)).toEqual([inDays(-10), inDays(-10)])
    expect(after('end', 2)).toEqual([inDays(-14), inDays(2)])
  })

  it('moves only the start when nothing says how long it takes', () => {
    expect(dates(nextWeek({ dueOn: null }), { days: 1 })).toEqual([inDays(8), null])
  })

  it('lets the end follow from the duration, unless a person has set it', () => {
    const suggested = { startOn: inDays(7), dueOn: inDays(11), personId: 'ana' }
    const timeOff = [{ from: inDays(14), to: inDays(18) }]
    const own = period({ members: [{ ...defaultMember('ana'), timeOff }] })
    const byTool = nextWeek({}, { durationWeeks: 1, suggested })
    expect(move(byTool, { days: 1 }, own)).toEqual({
      to: { startOn: inDays(8), dueOn: inDays(21), personIds: ['ana'] },
      suggested: { startOn: null, dueOn: inDays(21), personId: 'ana' },
    })
    // A firm end is a promise, also when the tool had suggested it.
    const firm = nextWeek({}, { durationWeeks: 3, suggested, firmOn: inDays(11) })
    expect(dates(firm, { days: 1 }, own)).toEqual([inDays(8), inDays(14)])
    const byPerson = nextWeek({}, { durationWeeks: 3 })
    expect(move(byPerson, { days: 1 }, own)).toEqual({
      to: { startOn: inDays(8), dueOn: inDays(14), personIds: ['ana'] },
      suggested: { startOn: null, dueOn: null, personId: null },
    })
  })
})

describe('pulling the end', () => {
  it('changes only the end, back to the start', () => {
    expect(dates(nextWeek(), { part: 'end', days: 2 })).toEqual([inDays(7), inDays(14)])
    expect(dates(nextWeek(), { part: 'end', days: -20 })).toEqual([inDays(7), inDays(7)])
    const started = planned({ startOn: inDays(-7), dueOn: inDays(4) })
    expect(dates(started, { part: 'end', days: -5 })).toEqual([inDays(-7), inDays(-3)])
  })

  it('gives an end to a project without one', () => {
    expect(dates(planned(), { part: 'end', days: -1 })).toEqual([TODAY, inDays(67)])
  })

  it('counts as set by a person', () => {
    const suggested = { startOn: inDays(7), dueOn: inDays(11), personId: 'ana' }
    expect(move(nextWeek({}, { suggested }), { part: 'end', days: 3 }).suggested).toEqual({
      ...suggested,
      dueOn: null,
    })
  })
})

describe('pulling the start', () => {
  it('changes only the start, up to the end', () => {
    expect(dates(nextWeek(), { part: 'start', days: 2 })).toEqual([inDays(9), inDays(11)])
    expect(dates(nextWeek(), { part: 'start', days: -2 })).toEqual([inDays(4), inDays(11)])
    expect(dates(nextWeek(), { part: 'start', days: 20 })).toEqual([inDays(11), inDays(11)])
    const started = planned({ startOn: inDays(-7), dueOn: inDays(4) })
    expect(dates(started, { part: 'start', days: 8 })).toEqual([inDays(1), inDays(4)])
  })

  it('keeps an end that was suggested, or that is not set', () => {
    const suggested = { startOn: inDays(7), dueOn: inDays(11), personId: 'ana' }
    const one = nextWeek({}, { durationWeeks: 1, suggested })
    expect(move(one, { part: 'start', days: 1 })).toEqual({
      to: { startOn: inDays(8), dueOn: inDays(11), personIds: ['ana'] },
      suggested: { ...suggested, startOn: null },
    })
    expect(dates(planned(), { part: 'start', days: 1 })).toEqual([inDays(1), null])
  })
})

describe('giving it to someone else', () => {
  const people = (personIds: string[], from: string | null, to: string | null) =>
    move(nextWeek({}, { personIds }), { person: { from, to } }).to.personIds

  it('replaces the person of the row, and nobody else', () => {
    expect(people(['ana', 'tom'], 'ana', 'leo')).toEqual(['leo', 'tom'])
    expect(people(['ana', 'tom'], 'ana', 'tom')).toEqual(['tom'])
    expect(people(['ana'], 'ana', 'ana')).toEqual(['ana'])
    expect(people([], null, 'ana')).toEqual(['ana'])
    expect(people(['ana'], 'ana', null)).toEqual([])
  })

  it('keeps the dates, and what the tool suggested for them', () => {
    const suggested = { startOn: inDays(7), dueOn: inDays(11), personId: 'ana' }
    const one = nextWeek({}, { durationWeeks: 3, suggested })
    expect(move(one, { person: { from: 'ana', to: 'tom' } })).toEqual({
      to: { startOn: inDays(7), dueOn: inDays(11), personIds: ['tom'] },
      suggested: { ...suggested, personId: null },
    })
  })
})

describe('a project without a start', () => {
  const loose = (
    project: Partial<Project> = {},
    plan: Partial<ProjectPlan> = {},
    own = period(),
  ) => {
    const whole = wholePlan(own, [
      planned({ startOn: null, ...project }, { durationWeeks: 1, personIds: [], ...plan }, own),
    ])
    const [one] = whole.projects
    return one ? placeToDragFrom(one, whole) : null
  }

  it('waits on the first day after today, for its duration and buffer', () => {
    expect(loose({}, {}, period({ bufferShare: 0.2 }))).toEqual({
      from: inDays(1),
      to: inDays(8),
    })
    const later = period({ startOn: inDays(12), endOn: inDays(60) })
    expect(loose({}, {}, later)).toEqual({ from: inDays(14), to: inDays(18) })
  })

  it('waits right before the end that is set', () => {
    expect(loose({ dueOn: inDays(16) })).toEqual({ from: inDays(10), to: inDays(16) })
    expect(loose({ dueOn: inDays(2) })).toEqual({ from: inDays(1), to: inDays(2) })
    expect(loose({ dueOn: inDays(-3) })).toBeNull()
    // It can still be dragged when the end is after the period.
    const short = period({ endOn: inDays(11) })
    expect(loose({ dueOn: inDays(39) }, {}, short)).toEqual({ from: inDays(11), to: inDays(39) })
  })

  it('has no place without a duration, or in a period without days left', () => {
    expect(loose({}, { durationWeeks: null })).toBeNull()
    expect(loose({}, {}, period({ startOn: inDays(-20), endOn: TODAY }))).toBeNull()
  })

  it('gets its dates where someone drops it, even without moving it', () => {
    const one = planned({ startOn: null }, { durationWeeks: 1, personIds: [] })
    const person = { from: null, to: 'tom' }
    expect(move(one, { person }).to).toEqual({
      startOn: inDays(1),
      dueOn: inDays(7),
      personIds: ['tom'],
    })
    expect(dates(one, { days: 8 })).toEqual([inDays(9), inDays(15)])
  })
})

it('counts working days, not weekends', () => {
  expect(workdaysMoved(TODAY, inDays(7))).toBe(5)
  expect(workdaysMoved(inDays(7), TODAY)).toBe(-5)
  expect(workdaysMoved(TODAY, TODAY)).toBe(0)
})
