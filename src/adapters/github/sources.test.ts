import { beforeEach, expect, it } from 'vitest'
import { createGithubSources, type Repo } from './sources.ts'
import type { Send } from './tracker.ts'

const repository = (databaseId: number, nameWithOwner: string, others = {}) => ({
  databaseId,
  nameWithOwner,
  viewerPermission: 'WRITE',
  hasIssuesEnabled: true,
  isArchived: false,
  ...others,
})
const MINE = [
  repository(1, 'ana/shop', { viewerPermission: 'ADMIN' }),
  repository(2, 'ana/shop-api'),
  repository(3, 'ana/old', { isArchived: true }),
  repository(4, 'ana/no-issues', { hasIssuesEnabled: false }),
  repository(5, 'tom/only-reads', { viewerPermission: 'READ' }),
]
const OTHERS = [
  repository(6, 'acme/shop'),
  repository(7, 'acme/public', { viewerPermission: 'READ' }),
]

let saved: Repo[]
let asked: string[]
let isOffline: boolean
/** Repositories that an organization keeps from the `gh` program. */
let hidden: null[]

const send: Send = <Answer>(query: string, { owner, name }: Record<string, unknown>) => {
  asked.push(/^query (\w+)/.exec(query)?.[1] ?? '')
  if (isOffline) return Promise.reject(new Error('Offline'))
  const called = `${String(owner)}/${String(name)}`
  const answer = query.startsWith('query Mine')
    ? { viewer: { repositories: { nodes: [...hidden, ...MINE] } } }
    : { repository: OTHERS.find(({ nameWithOwner }) => nameWithOwner === called) ?? null }
  return Promise.resolve(answer as Answer)
}
const start = () =>
  createGithubSources(send, {
    load: () => Promise.resolve(saved),
    save: (next) => {
      saved = next
      return Promise.resolve()
    },
  })
const namesFor = async (text: string) => (await start().find(text)).map(({ name }) => name)

beforeEach(() => {
  saved = []
  asked = []
  isOffline = false
  hidden = []
})

it('finds the repositories whose issues someone can change', async () => {
  expect(await namesFor('')).toEqual(['ana/shop', 'ana/shop-api'])
  expect(await namesFor('API')).toEqual(['ana/shop-api'])
  expect(await namesFor('only-reads')).toEqual([])
})

it('links to the page that gives access only for an admin', async () => {
  hidden = [null]
  expect((await start().find('')).map(({ addPeopleUrl }) => addPeopleUrl)).toEqual([
    'https://github.com/ana/shop/settings/access',
    null,
  ])
})

it('looks up any other one by its whole name or its address', async () => {
  expect(await namesFor('acme/shop')).toEqual(['acme/shop'])
  for (const rest of ['/issues', '?tab=readme-ov-file', '#readme'])
    expect(await namesFor(`https://github.com/acme/shop${rest}`)).toEqual(['acme/shop'])
  expect(await namesFor('github.com/acme/shop')).toEqual(['acme/shop'])
  expect(await namesFor('acme/public')).toEqual([])
  expect(await namesFor('acme/nothing')).toEqual([])
  asked = []
  expect(await namesFor('ana/shop')).toEqual(['ana/shop', 'ana/shop-api'])
  expect(asked).toEqual(['Mine'])
})

it('asks again after a search that failed', async () => {
  const sources = start()
  isOffline = true
  await expect(sources.find('')).rejects.toThrow('Offline')
  isOffline = false
  expect(await sources.find('')).toHaveLength(2)
})

it('keeps what someone chose, each of them once', async () => {
  const sources = start()
  const [shop, api] = await sources.find('')
  if (!shop || !api) throw new Error('Nothing found')
  // By name, so that an undo puts one back in its place.
  for (const one of [api, shop, api]) await sources.add(one)
  expect(saved).toEqual([
    { id: '1', name: 'ana/shop' },
    { id: '2', name: 'ana/shop-api' },
  ])
  // It stays known, because the search leaves out one that was archived since.
  await sources.remove('1')
  expect((await sources.loadRemoved()).map(({ name }) => name)).toEqual(['ana/shop'])
  await sources.add(shop)
  expect(await sources.loadRemoved()).toEqual([])
  expect(saved).toHaveLength(2)
})
