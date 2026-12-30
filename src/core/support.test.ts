import { describe, expect, it } from 'vitest'
import { aroundIn, commitmentsOf } from './calendar.ts'
import type { Member, Period, PlannedProject, Turn } from './model.ts'
import {
  nextOpenTurn,
  suggestTurns,
  type TurnProblem,
  turnProblems,
  turnsIn,
  turnsOff,
  turnsToKeep,
} from './support.ts'
import { defaultMember, supportOf, turnsOf } from './team.ts'
import { type Extra, inDays, period, planned, TODAY, wholePlan } from './testing.ts'

/** Ten weeks make five turns of two weeks. */
const rotation = (extra: Extra = {}): Period => period({ supportPeople: 1, ...extra })
const turn = (week: number, ...personIds: string[]): Turn => ({
  from: inDays(week * 7),
  to: inDays(week * 7 + 13),
  personIds,
})
const names = (
  own: Period,
  projects: PlannedProject[] = [],
  periods = [own],
  today = TODAY,
): string[] =>
  suggestTurns(own, { ...aroundIn(wholePlan(own, projects, { today })), periods }).map(
    ({ turn: { personIds } }) => (personIds.length === 0 ? 'nobody' : personIds.join('+')),
  )
const member = (personId: string, extra: Partial<Member> = {}): Member => ({
  ...defaultMember(personId),
  ...extra,
})

describe('turns', () => {
  it('follow each other, and the last one stops with the period', () => {
    const own = rotation({ endOn: inDays(34), turns: [turn(2, 'ana')] })
    expect(turnsIn(own)).toStrictEqual([
      turn(0),
      turn(2, 'ana'),
      { from: inDays(28), to: inDays(34), personIds: [] },
    ])
    expect(turnsIn(period())).toStrictEqual([])
  })

  it('can miss someone, from the first one that is not over', () => {
    const own = rotation({ endOn: inDays(41), turns: [turn(2, 'ana')] })
    expect(nextOpenTurn(own, TODAY)).toStrictEqual(turn(0))
    expect(nextOpenTurn(own, inDays(14))).toStrictEqual(turn(4))
    expect(nextOpenTurn(rotation({ endOn: inDays(13), turns: [turn(0, 'ana')] }), TODAY)).toBe(
      undefined,
    )
  })

  it('stop counting when the rotation is off', () => {
    const own = rotation({ turns: [turn(0, 'ana')] })
    expect(turnsOf('ana', [own])).toHaveLength(1)
    expect(turnsOf('ana', [{ ...own, team: { ...own.team, supportPeople: 0 } }])).toStrictEqual([])
  })

  it('are one stretch when they follow each other, also on two teams', () => {
    const own = rotation({ turns: [turn(0, 'ana'), turn(2, 'ana')] })
    const short = { ...turn(1, 'ana'), to: inDays(9) }
    const other = rotation({ turns: [short, turn(6, 'ana')] })
    expect(supportOf('ana', [other, own])).toStrictEqual([
      { from: inDays(0), to: inDays(27) },
      { from: inDays(42), to: inDays(55) },
    ])
  })

  it('make place for one that already has its own dates', () => {
    const now = { from: inDays(-2), to: inDays(11), personIds: ['ana'] }
    const own = rotation({ startOn: inDays(-16), endOn: inDays(32), supportWeeks: 3, turns: [now] })
    expect(turnsIn(own)).toStrictEqual([
      { from: inDays(-16), to: inDays(-3), personIds: [] },
      now,
      { from: inDays(12), to: inDays(32), personIds: [] },
    ])
  })

  it('do not go on after the period', () => {
    const own = rotation({ turns: [turn(0, 'ana')] })
    expect(turnsToKeep(own, { ...own, endOn: inDays(9) }, TODAY)).toStrictEqual([
      { ...turn(0, 'ana'), to: inDays(9) },
    ])
  })

  it('that nobody is on make place for new ones', () => {
    const own = rotation({ turns: [turn(0, 'ana'), turn(2)] })
    expect(turnsToKeep(own, own, TODAY)).toStrictEqual([turn(0, 'ana')])
  })

  it('that have not started go away when the rhythm changes', () => {
    const turns = [turn(-2, 'tom'), turn(0, 'ana'), turn(2, 'tom')]
    const keep = (change: Extra): number =>
      turnsToKeep(rotation({ turns }), rotation({ turns, ...change }), TODAY).length
    expect(keep({ supportPeople: 2, name: 'New name' })).toBe(3)
    expect(keep({ supportWeeks: 1 })).toBe(2)
    expect(keep({ supportPeople: 0 })).toBe(2)
    expect(keep({ startOn: inDays(1) })).toBe(2)
    expect(keep({ endOn: inDays(13) })).toBe(2)
  })
})

describe('sharing the turns', () => {
  it('gives everyone about as many, in the order of the team', () => {
    expect(names(rotation())).toStrictEqual(['ana', 'tom', 'ana', 'tom', 'ana'])
  })

  it('keeps the turns that someone is on, and skips the ones that are over', () => {
    const own = rotation({ turns: [turn(0, 'ana'), turn(2, 'ana')] })
    expect(names(own)).toStrictEqual(['tom', 'tom', 'ana'])
    expect(names(own, [], [own], inDays(42))).toStrictEqual(['tom', 'tom'])
  })

  it('says who gets two turns in a row, unless they are alone in the rotation', () => {
    const repeats = (own: Period): unknown[][] =>
      suggestTurns(own, { periods: [own], commitments: [], today: TODAY }).map(
        ({ again, passedOver }) => [...again, ...passedOver],
      )
    expect(repeats(rotation({ endOn: inDays(27) }))).toStrictEqual([[], []])
    const away = [{ from: inDays(14), to: inDays(16) }]
    const members = [member('ana'), member('tom', { timeOff: away })]
    expect(repeats(rotation({ members, endOn: inDays(27) }))).toStrictEqual([
      [],
      [
        { personId: 'ana', inARow: 2 },
        { personId: 'tom', reason: 'off', projects: [] },
      ],
    ])
    expect(repeats(rotation({ members: [member('ana')], endOn: inDays(27) }))).toStrictEqual([
      [],
      [],
    ])
    // The turn that someone already had can also be the later one.
    const early = [{ from: inDays(0), to: inDays(2) }]
    const later = [member('ana'), member('tom', { timeOff: early })]
    const own = rotation({ members: later, turns: [turn(2, 'ana')], endOn: inDays(27) })
    expect(repeats(own)[0]?.[0]).toStrictEqual({ personId: 'ana', inARow: 2 })
  })

  it('says what speaks against everyone else then', () => {
    const own = rotation({
      endOn: inDays(55),
      projectsAtOnce: 1,
      turns: [turn(0, 'ana'), turn(6, 'leo')],
      members: ['ana', 'tom', 'leo', 'wei'].map((personId) => member(personId)),
    })
    const elsewhere = rotation({ id: 'other', teamId: 'other', turns: [turn(2, 'wei')] })
    const urgent = planned({}, { rank: 1 })
    const tomIsNeeded = { personId: 'tom', turn: turn(2), planned: urgent }
    // Leo is at the limit, so the lower of two projects would pause.
    const running = planned({ startOn: TODAY, dueOn: inDays(27) }, { rank: 2, personIds: ['leo'] })
    const all = wholePlan(own, [running], { periods: [own, elsewhere] })
    const [next] = suggestTurns(own, aroundIn(all), [tomIsNeeded])
    // Being in the way of a project counts more than having had fewer turns.
    expect(next?.again).toStrictEqual([{ personId: 'ana', inARow: 2 }])
    const reasons = next?.passedOver.map(({ projects, ...one }) => ({
      ...one,
      projects: projects.map(({ project }) => project.id),
    }))
    expect(reasons).toStrictEqual([
      { personId: 'tom', reason: 'project', projects: [urgent.project.id] },
      { personId: 'leo', reason: 'full', projects: [running.project.id] },
      { personId: 'wei', reason: 'other-team', projects: [] },
    ])
  })

  it('counts someone who is back by now', () => {
    const timeOff = [{ from: inDays(0), to: inDays(2) }]
    const own = rotation({ members: [member('ana', { timeOff })], endOn: inDays(13) })
    expect(names(own)).toStrictEqual(['nobody'])
    expect(names(own, [], [own], inDays(3))).toStrictEqual(['ana'])
    // The same goes for a turn on another team.
    const free = rotation({ members: [member('ana')], endOn: inDays(13) })
    const before = [{ from: inDays(-11), to: inDays(2), personIds: ['ana'] }]
    const other = rotation({ id: 'other', teamId: 'other', startOn: inDays(-11), turns: before })
    expect(names(free, [], [free, other])).toStrictEqual(['nobody'])
    expect(names(free, [], [free, other], inDays(3))).toStrictEqual(['ana'])
  })

  it('puts two people on a turn, and says when there are not enough', () => {
    const own = rotation({ supportPeople: 3, endOn: inDays(13) })
    const [only] = suggestTurns(own, { periods: [own], commitments: [], today: TODAY })
    expect(only).toStrictEqual({
      turn: turn(0, 'ana', 'tom'),
      before: [],
      missing: 1,
      again: [],
      passedOver: [],
    })
  })

  it('leaves out people who are off or not in the rotation', () => {
    const away = { from: inDays(2), to: inDays(4) }
    const members = [member('ana', { timeOff: [away] }), member('leo', { takesTurns: false })]
    expect(names(rotation({ members, endOn: inDays(27) }))).toStrictEqual(['nobody', 'ana'])
  })

  it('does not mind a day or two off, unless that is all of the turn', () => {
    const timeOff = [{ from: inDays(9), to: inDays(15) }]
    const members = [member('ana', { timeOff })]
    // Wednesday to Friday, and then Monday and Tuesday.
    const own = rotation({ members, endOn: inDays(27) })
    expect(names(own)).toStrictEqual(['nobody', 'ana'])
    const later = [{ from: inDays(10), to: inDays(15) }]
    const both = rotation({ members: [member('ana', { timeOff: later })], endOn: inDays(27) })
    expect(names(both)).toStrictEqual(['ana', 'ana'])
    expect(names(rotation({ ...both, members, endOn: inDays(15) }))).toStrictEqual([
      'nobody',
      'nobody',
    ])
  })

  it('does not make a problem of one day off when a turn is almost over', () => {
    // The second Friday.
    const timeOff = [{ from: inDays(11), to: inDays(11) }]
    const own = rotation({ members: [member('ana', { timeOff })], turns: [turn(0, 'ana')] })
    expect(turnsOff(own, [own], inDays(11))).toStrictEqual([])
    expect(
      turnProblems('ana', turn(0, 'ana'), own, {
        periods: [own],
        commitments: [],
        today: inDays(11),
      }),
    ).toStrictEqual([])
    // But nobody gets a turn for only that day.
    expect(names({ ...own, turns: [] }, [], [own], inDays(11))[0]).toBe('nobody')
  })

  it('prefers someone with room, then whoever waited longest', () => {
    const two = { endOn: inDays(13) }
    const busy = [planned({ dueOn: inDays(9) }), planned({ dueOn: inDays(9) })]
    expect(names(rotation(two), busy)).toStrictEqual(['tom'])
    expect(names(rotation(two), busy.slice(0, 1))).toStrictEqual(['ana'])

    const before = rotation({
      id: 'before',
      startOn: inDays(-28),
      endOn: inDays(-1),
      turns: [turn(-4, 'tom'), turn(-2, 'ana')],
    })
    const own = rotation(two)
    expect(names(own, [], [before, own])).toStrictEqual(['tom'])
  })

  it('gives nobody two turns in a row when someone else has as many', () => {
    const own = rotation({ turns: [turn(2, 'ana'), turn(6, 'tom')] })
    expect(names(own)[0]).toBe('tom')
    // Both would. Tom waited longer.
    const between = rotation({ turns: [turn(0, 'ana'), turn(4, 'tom')] })
    expect(names(between)[0]).toBe('tom')
  })

  it('does not put someone on support for two teams at once', () => {
    const other = rotation({ id: 'other', teamId: 'other', turns: [turn(0, 'ana')] })
    const own = rotation({ endOn: inDays(13) })
    expect(names(own, [], [other, own])).toStrictEqual(['tom'])
    // Also when the other team's turn begins earlier.
    const earlier = { ...other, startOn: inDays(-7), turns: [turn(-1, 'ana')] }
    const alone = { ...own, team: { ...own.team, members: [member('ana')] } }
    expect(names(alone, [], [earlier, alone])).toStrictEqual(['nobody'])
    expect(names(alone, [], [alone])).toStrictEqual(['ana'])
  })
})

describe('someone put on a turn by hand', () => {
  it('pauses a project of another team by the limit of that team', () => {
    const problems = (projectsAtOnce: number, othersAtOnce: number): TurnProblem[] => {
      const own = rotation({ projectsAtOnce, turns: [turn(0, 'ana')] })
      const other = period({ id: 'other', teamId: 'other', projectsAtOnce: othersAtOnce })
      const periods = [own, other]
      const commitments = commitmentsOf(wholePlan(own, [planned({}, {}, other)], { periods }))
      return turnProblems('ana', turn(0, 'ana'), own, { periods, commitments, today: TODAY })
    }
    expect(problems(2, 1)).toStrictEqual(['project-pauses'])
    expect(problems(1, 2)).toStrictEqual([])
  })

  it('comes with a warning when something is wrong', () => {
    const away = { from: inDays(2), to: inDays(4) }
    const own = rotation({
      members: [member('ana', { timeOff: [away] }), member('leo', { takesTurns: false })],
    })
    const problems = (
      personId: string,
      projects: PlannedProject[] = [],
      today = TODAY,
    ): TurnProblem[] => {
      const now = { ...own, turns: [turn(0, personId)] }
      const commitments = commitmentsOf(wholePlan(now, projects))
      return turnProblems(personId, turn(0, personId), now, { periods: [now], commitments, today })
    }
    expect(problems('ana')).toStrictEqual(['away'])
    expect(problems('leo')).toStrictEqual(['not-in-rotation'])
    expect(problems('guest')).toStrictEqual(['not-on-team'])
    const two = [planned({}, { personIds: ['leo'] }), planned({}, { personIds: ['leo'] })]
    expect(problems('leo', two)).toStrictEqual(['not-in-rotation', 'project-pauses'])
    const busy = [planned({}, { personIds: ['ana'] }), planned({}, { personIds: ['ana'] })]
    expect(problems('ana', busy)).toStrictEqual(['away', 'project-pauses'])
    expect(problems('ana', busy.slice(0, 1))).toStrictEqual(['away'])
    expect(problems('ana', [], inDays(4))).toStrictEqual([])
    // Not when the other person goes on with it, or when there is one project left.
    const shared = [...two.slice(0, 1), planned({}, { personIds: ['leo', 'tom'] })]
    expect(problems('leo', shared)).toStrictEqual(['not-in-rotation'])
    const delivered = [
      ...two.slice(0, 1),
      planned({ finishedOn: inDays(3) }, { personIds: ['leo'] }),
    ]
    expect(problems('leo', delivered, inDays(4))).toStrictEqual(['not-in-rotation'])
  })
})
