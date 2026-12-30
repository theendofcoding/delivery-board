import { describe, expect, it } from 'vitest'
import type { PeriodLength, StoredPeriod, Team } from './model.ts'
import {
  allPeriods,
  currentPeriod,
  isUsualLength,
  leftOver,
  lengthOf,
  nameWithLength,
} from './periods.ts'
import { inDays, period, planned, TODAY } from './testing.ts'

describe('periods', () => {
  const past = period({ id: 'past', startOn: inDays(-91), endOn: inDays(-1) })
  const now = period({ id: 'now', name: 'Q2', endOn: inDays(90) })

  it('opens on the period that includes today, or the last one', () => {
    expect(currentPeriod([past, now], TODAY)?.id).toBe('now')
    expect(currentPeriod([now, past], inDays(200))?.id).toBe('now')
    expect(currentPeriod([], TODAY)).toBeUndefined()
  })

  it('opens on the next period between two periods', () => {
    const later = period({ id: 'later', startOn: inDays(100), endOn: inDays(150) })
    const latest = period({ id: 'latest', startOn: inDays(151), endOn: inDays(200) })
    expect(currentPeriod([past, latest, later], TODAY)?.id).toBe('later')
  })

  it('finds what a team left unfinished in periods that are over', () => {
    const second = { ...planned({}, { rank: 2 }), period: past }
    const inPast = { ...planned({}, { rank: 1 }), period: past }
    const delivered = { ...planned({ finishedOn: inDays(-3) }), period: past }
    const all = [second, inPast, delivered, planned({}), { ...planned({}), period: null }]
    expect(leftOver(all, 't', TODAY)).toStrictEqual([inPast, second])
    expect(leftOver(all, 'other', TODAY)).toStrictEqual([])
  })

  const twoWeeks: PeriodLength = { count: 14, unit: 'day' }
  const upcoming = (team: Partial<Team>, stored: StoredPeriod[] = [], today = TODAY): string[] =>
    allPeriods([{ ...now.team, ...team }], stored, today).unused.map(
      ({ name, startOn, endOn }) => `${name}: ${startOn} to ${endOn}`,
    )

  it('renames a first quarter when periods get another length, but no name that someone chose', () => {
    const own = { ...now, name: 'Q1 2027', startOn: '2027-01-01' }
    const quarterly = {
      ...own,
      team: { ...own.team, periodLength: { count: 3, unit: 'month' } },
    } as const
    const weeks = { count: 42, unit: 'day' } as const
    expect(nameWithLength(quarterly, undefined, weeks)).toBe('Cycle 1')
    expect(nameWithLength({ ...quarterly, name: 'Launch' }, undefined, weeks)).toBe('Launch')
  })

  it('counts Monday to Friday as whole weeks', () => {
    const dates = { startOn: inDays(0), endOn: inDays(39) }
    expect(lengthOf(dates)).toStrictEqual({ count: 42, unit: 'day' })
    expect(isUsualLength(dates, { ...now.team, periodLength: { count: 42, unit: 'day' } })).toBe(
      true,
    )
    expect(lengthOf({ startOn: inDays(1), endOn: inDays(39) })).toStrictEqual({
      count: 39,
      unit: 'day',
    })
  })

  it('gives a new team the period of today and the next one', () => {
    expect(upcoming({})).toStrictEqual([
      'Q1 2026: 2026-01-01 to 2026-03-31',
      'Q2 2026: 2026-04-01 to 2026-06-30',
    ])
  })

  it('begins with the next one when hardly anything is left of the first', () => {
    expect(upcoming({}, [], '2026-03-08')[0]).toMatch(/^Q1 2026/u)
    expect(upcoming({}, [], '2026-03-20')).toStrictEqual(['Q2 2026: 2026-04-01 to 2026-06-30'])
  })

  it('always has one more after the last one that is used', () => {
    const [current, next] = allPeriods([now.team], [], TODAY).unused
    if (!current || !next) {
      throw new Error('No periods')
    }
    expect(upcoming({}, [current])).toStrictEqual(['Q2 2026: 2026-04-01 to 2026-06-30'])
    expect(upcoming({}, [next, current])).toStrictEqual(['Q3 2026: 2026-07-01 to 2026-09-30'])
    expect(
      allPeriods([now.team], [next, current], TODAY).periods.map(({ name }) => name),
    ).toStrictEqual(['Q1 2026', 'Q2 2026', 'Q3 2026'])
  })

  it('goes on from the last one, and counts on from its name', () => {
    const own = period({ name: 'Sprint 9', startOn: inDays(-3), endOn: inDays(10) })
    expect(upcoming({ periodLength: twoWeeks }, [own])).toStrictEqual([
      'Sprint 10: 2026-03-13 to 2026-03-26',
    ])
    expect(upcoming({}, [{ ...own, name: 'Winter 2026' }])).toStrictEqual([
      'Cycle 1: 2026-03-13 to 2026-06-12',
    ])
  })

  it('counts on from the last quarter of a year, also when quarters start on another day', () => {
    const own = period({ name: 'Q4 2025', startOn: '2025-12-15', endOn: '2026-03-14' })
    expect(upcoming({}, [own])[0]).toMatch(/^Q1 2026: 2026-03-15/u)
    expect(upcoming({}, [{ ...own, name: 'Q1 2026' }])[0]).toMatch(/^Q2 2026: 2026-03-15/u)
  })

  it('counts quarters on only for periods of three months', () => {
    const own = period({ name: 'Q1 2026', startOn: '2026-01-01', endOn: '2026-03-31' })
    expect(upcoming({ periodLength: twoWeeks }, [own])[0]).toMatch(/^Cycle 1: 2026-04-01/u)
  })

  it('measures a period in months when that fits, and otherwise in days', () => {
    const length = (startOn: string, endOn: string): string => {
      const { count, unit } = lengthOf({ startOn, endOn })
      return `${count} ${unit}`
    }
    expect(length('2026-01-01', '2026-03-31')).toBe('3 month')
    expect(length('2026-01-15', '2026-02-14')).toBe('1 month')
    expect(length('2026-03-02', '2026-03-15')).toBe('14 day')
    expect(length('2026-03-02', '2026-03-02')).toBe('1 day')
    const { team } = now
    expect(isUsualLength({ startOn: '2026-04-01', endOn: '2026-06-30' }, team)).toBe(true)
    expect(isUsualLength({ startOn: '2026-04-01', endOn: '2026-06-29' }, team)).toBe(false)
  })

  it('never gives two periods the same id', () => {
    const own = period({ id: 't-2026-04-01', startOn: '2026-01-01', endOn: '2026-03-31' })
    const { unused } = allPeriods([now.team], [own], TODAY)
    expect(unused.map(({ id }) => id)).toStrictEqual(['t-2026-04-01-2'])
  })

  it('leaves out periods that went by without being used', () => {
    const own = period({ name: 'Sprint 9', startOn: inDays(-70), endOn: inDays(-57) })
    expect(upcoming({ periodLength: twoWeeks }, [own])).toStrictEqual([
      'Sprint 10: 2026-03-02 to 2026-03-15',
      'Sprint 11: 2026-03-16 to 2026-03-29',
    ])
  })

  it('keeps the periods of each team apart', () => {
    const other = period({ id: 'theirs', teamId: 'other', startOn: inDays(-1), endOn: inDays(5) })
    const { periods, unused } = allPeriods([now.team, other.team], [other], TODAY)
    expect(periods.map(({ team }) => team.id)).toStrictEqual(['t', 't', 'other', 'other'])
    expect(unused.map(({ id }) => id)).toStrictEqual([
      't-2026-01-01',
      't-2026-04-01',
      'other-2026-03-08',
    ])
  })
})
