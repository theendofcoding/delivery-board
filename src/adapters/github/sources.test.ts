import { beforeEach, expect, it } from 'vitest'
import type { SourceStore } from '../../ports.ts'
import { createGithubSources, type Repository } from './sources.ts'
import type { Send } from './tracker.ts'
import { trusted } from './trusted.ts'

type Answer = {
  databaseId: number
  nameWithOwner: string
  viewerPermission: string
  hasIssuesEnabled: boolean
  isArchived: boolean
}
const repository = (
  databaseId: number,
  nameWithOwner: string,
  others: Partial<Answer> = {},
): Answer => ({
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

let saved: Repository[]
let asked: string[]
let isOffline: boolean
/** Repositories that an organization keeps from the `gh` program. */
let hidden: null[]

const send: Send = async <Data>(query: string, { owner, name }: Record<string, unknown>) => {
  asked.push(/^query (\w+)/u.exec(query)?.[1] ?? '')
  if (isOffline) {
    throw new Error('Offline')
  }
  const called = `${String(owner)}/${String(name)}`
  const answer = query.startsWith('query Mine')
    ? { viewer: { repositories: { nodes: [...hidden, ...MINE] } } }
    : { repository: OTHERS.find(({ nameWithOwner }) => nameWithOwner === called) ?? null }
  return trusted<Data>(answer)
}
const start = (): SourceStore =>
  createGithubSources(send, {
    load: async () => saved,
    save: async (next) => {
      saved = next
    },
  })
const namesFor = async (text: string): Promise<string[]> =>
  (await start().find(text)).map(({ name }) => name)

beforeEach(() => {
  saved = []
  asked = []
  isOffline = false
  hidden = []
})

it('finds the repositories whose issues someone can change', async () => {
  expect(await namesFor('')).toStrictEqual(['ana/shop', 'ana/shop-api'])
  expect(await namesFor('API')).toStrictEqual(['ana/shop-api'])
  expect(await namesFor('only-reads')).toStrictEqual([])
})

it('links to the page that gives access only for an admin', async () => {
  hidden = [null]
  expect((await start().find('')).map(({ addPeopleUrl }) => addPeopleUrl)).toStrictEqual([
    'https://github.com/ana/shop/settings/access',
    null,
  ])
})

it('looks up any other one by its whole name or its address', async () => {
  expect(await namesFor('acme/shop')).toStrictEqual(['acme/shop'])
  for (const rest of ['/issues', '?tab=readme-ov-file', '#readme']) {
    expect(await namesFor(`https://github.com/acme/shop${rest}`)).toStrictEqual(['acme/shop'])
  }
  expect(await namesFor('github.com/acme/shop')).toStrictEqual(['acme/shop'])
  expect(await namesFor('acme/public')).toStrictEqual([])
  expect(await namesFor('acme/nothing')).toStrictEqual([])
  asked = []
  expect(await namesFor('ana/shop')).toStrictEqual(['ana/shop', 'ana/shop-api'])
  expect(asked).toStrictEqual(['Mine'])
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
  if (!shop || !api) {
    throw new Error('Nothing found')
  }
  // By name, so that an undo puts one back in its place.
  for (const one of [api, shop, api]) {
    await sources.add(one)
  }
  expect(saved).toStrictEqual([
    { id: '1', name: 'ana/shop' },
    { id: '2', name: 'ana/shop-api' },
  ])
  // It stays known, because the search leaves out one that was archived since.
  await sources.remove('1')
  expect((await sources.loadRemoved()).map(({ name }) => name)).toStrictEqual(['ana/shop'])
  await sources.add(shop)
  expect(await sources.loadRemoved()).toStrictEqual([])
  expect(saved).toHaveLength(2)
})
