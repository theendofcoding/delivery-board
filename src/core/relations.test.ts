import { describe, expect, it } from 'vitest'
import type { Issue } from './model.ts'
import {
  canRelate,
  isRelated,
  type Linked,
  matchesOf,
  openBlockers,
  type Relation,
} from './relations.ts'
import { planned } from './testing.ts'

const linked = (id: string, blockedByIds: string[] = [], relatedIds: string[] = []): Linked => ({
  id,
  blockedByIds,
  relatedIds,
  duplicateOfId: null,
})

describe('which relations someone can add', () => {
  const [first, second, third] = [linked('1'), linked('2', ['1']), linked('3', ['2', '9'], ['1'])]
  const all = new Map([first, second, third].map((one) => [one.id, one]))
  const canAdd = (one: Linked, relation: Relation, other: Linked): boolean =>
    canRelate(one, other, relation, all)

  it('reads a relation from both ends', () => {
    expect(isRelated(second, first, 'blocked-by')).toBe(true)
    expect(isRelated(first, second, 'blocks')).toBe(true)
    expect(isRelated(first, second, 'blocked-by')).toBe(false)
    expect(isRelated(third, first, 'relates-to')).toBe(true)
  })

  it('allows no circle, also not through others', () => {
    expect(canAdd(first, 'blocked-by', third)).toBe(false)
    expect(canAdd(third, 'blocks', first)).toBe(false)
    expect(canAdd(third, 'blocked-by', first)).toBe(true)
    expect(canAdd(first, 'blocks', third)).toBe(true)
  })

  it('allows none with itself, and none twice', () => {
    expect(canAdd(first, 'relates-to', first)).toBe(false)
    expect(canAdd(second, 'blocked-by', first)).toBe(false)
    expect(canAdd(third, 'relates-to', first)).toBe(false)
    expect(canAdd(third, 'relates-to', second)).toBe(true)
  })

  it('gives a duplicate one original, and allows no circle', () => {
    const copy = { ...linked('4'), duplicateOfId: '1' }
    const copies = new Map([...all, [copy.id, copy]])
    const canLink = (one: Linked, relation: Relation, other: Linked): boolean =>
      canRelate(one, other, relation, copies)
    expect(isRelated(copy, first, 'duplicate-of')).toBe(true)
    expect(isRelated(first, copy, 'duplicated-by')).toBe(true)
    expect(canLink(copy, 'duplicate-of', second)).toBe(false)
    expect(canLink(second, 'duplicated-by', copy)).toBe(false)
    expect(canLink(first, 'duplicate-of', copy)).toBe(false)
    expect(canLink(second, 'duplicate-of', copy)).toBe(true)
    expect(canLink(first, 'duplicated-by', second)).toBe(true)
  })

  it('comes to an end when the tracker has a circle', () => {
    const [one, other] = [linked('1', ['2']), linked('2', ['1'])]
    const both = new Map([one, other].map((each) => [each.id, each]))
    expect(canRelate(linked('3'), one, 'blocked-by', both)).toBe(true)
  })
})

it('counts only what still blocks an issue', () => {
  const issue = (id: string, fields: Partial<Issue> = {}): Issue => ({
    id,
    key: id,
    url: null,
    projectId: 'A1',
    title: id,
    description: '',
    canDelete: true,
    assigneeId: null,
    createdOn: '2026-04-01',
    createdAt: '',
    statusChanges: [],
    blockedByIds: [],
    relatedIds: [],
    duplicateOfId: null,
    ...fields,
  })
  const blocked = issue('3', { blockedByIds: ['1', '2', 'elsewhere'] })
  const done = issue('2', { statusChanges: [{ on: '2026-04-02', to: 'done' }] })
  const projects = [
    { ...planned({ title: 'A1' }), issues: [issue('1'), done, blocked] },
    planned({ title: 'B2' }),
    planned({ title: 'C3', finishedOn: '2026-04-02' }),
  ]
  const ids = projects.map(({ project }) => project.id)
  const own = { ...blocked, blockedByIds: [...blocked.blockedByIds, ...ids] }
  expect(openBlockers(own, { projects, support: [] }).map(({ id }) => id)).toStrictEqual([
    ids[0],
    ids[1],
    '1',
  ])
})

/** The keys of what someone finds, in the order of the list. */
const keysFor = (text: string, ...all: [key: string, title: string, url?: string][]): string[] =>
  matchesOf(all, text, ([key, title, url = null]) => ({ key, title, url })).map(([key]) => key)

it('finds the one with the number that someone typed before those that only contain it', () => {
  const all: [string, string][] = [
    ['shop#1120', 'Add a cart'],
    ['shop#120', 'Pay by card'],
    ['shop#12', 'Ship 12 orders'],
  ]
  expect(keysFor('#12', ...all)).toStrictEqual(['shop#12', 'shop#120'])
  expect(keysFor('12 ', ...all)).toStrictEqual(['shop#12', 'shop#120', 'shop#1120'])
  expect(keysFor('SHOP#12', ...all)[0]).toBe('shop#12')
})

it('finds words by their start first, in any order and without accents', () => {
  const all: [string, string][] = [
    ['a-1', 'Meeting rooms'],
    ['a-2', 'Résumé for the internal page'],
    ['a-3', 'Invite a team'],
  ]
  expect(keysFor('in', ...all)).toStrictEqual(['a-2', 'a-3', 'a-1'])
  expect(keysFor('page  resume', ...all)).toStrictEqual(['a-2'])
  expect(keysFor('page cart', ...all)).toStrictEqual([])
})

it('goes by the name of a repository only when no title has what someone typed', () => {
  const all: [string, string][] = [
    ['web-app#1', 'Pay by card'],
    ['web-app#2', 'Rename the app'],
    ['shop#3', 'Print labels'],
  ]
  expect(keysFor('app', ...all)).toStrictEqual(['web-app#2'])
  expect(keysFor('web-app', ...all)).toStrictEqual(['web-app#1', 'web-app#2'])
  expect(keysFor('app 1', ...all)).toStrictEqual(['web-app#1'])
  // Together with a word of a title, it does count.
  expect(keysFor('web card', ...all)).toStrictEqual(['web-app#1'])
})

it('finds the one with exactly that title first', () => {
  expect(keysFor('Export', ['a-1', 'Export a report'], ['a-2', 'Export'])).toStrictEqual([
    'a-2',
    'a-1',
  ])
})

it('finds the one that a link leads to', () => {
  const url = 'https://github.com/ana/shop/issues/12'
  const all: [string, string, string?][] = [
    ['shop#120', 'Pay by card', `${url}0`],
    ['shop#12', 'Ship orders', url],
    ['shop#13', 'Print labels'],
  ]
  for (const text of [url, `${url}/`, `${url}#issuecomment-5`, `${url}?from=mail#issuecomment-5`]) {
    expect(keysFor(text, ...all)).toStrictEqual(['shop#12'])
  }
  // GitHub shows a second issue next to the first one this way.
  expect(keysFor(`${url}?issue=ana%7Cshop%7C13`, ...all)).toStrictEqual([])
})
