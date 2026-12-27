/** Projects and issues in GitHub, and the plan in files. See `server.ts`. */
import { dayOf } from '../../core/day.ts'
import { Refusal, type Services } from '../../ports.ts'
import { createPlanStore, type Plans } from '../planStore.ts'
import { createGithubSources, isChosen, type Repo } from './sources.ts'
import { createGithubTracker, type Attach, type Saved, type Send } from './tracker.ts'

const call = async (address: string, options?: RequestInit): Promise<unknown> => {
  const response = await fetch(address, options)
  const answer: unknown = await response.json()
  if (!response.ok) throw new Error(`${address}: ${JSON.stringify(answer)}`)
  return answer
}

type Problem = { type?: string; path?: unknown[] }
/**
 * A repository that is gone, or closed to this person, or an issue in one, such as one that blocks
 * another. The answer has `null` in its place.
 */
const isLost = ({ type = '', path }: Problem) =>
  ['NOT_FOUND', 'FORBIDDEN'].includes(type) &&
  (path?.[0] === 'repository' || path?.[0] === 'viewer' || path?.includes('blockedBy') === true)

const send: Send = async <Answer>(query: string, variables: Record<string, unknown>) => {
  const answer = (await call('/github', {
    method: 'POST',
    body: JSON.stringify({ query, variables }),
  })) as { data: Answer; errors?: Problem[]; message?: string }
  const isOnlyLost = answer.errors?.every(isLost) ?? answer.message === undefined
  if (!isOnlyLost) throw new Error(JSON.stringify(answer))
  return answer.data
}

/** In base64, because JSON has no place for the bytes. */
const textOf = async (file: File): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

const attach: Attach = async (to, images) => {
  const files = await Promise.all(
    images.map(async ({ name, file }) => ({ name, data: await textOf(file) })),
  )
  try {
    await call('/images', { method: 'POST', body: JSON.stringify({ ...to, files }) })
  } catch (reason) {
    if (String(reason).includes('unknown flag'))
      throw new Refusal('To add images, first update the gh program that this tool uses.')
    throw reason
  }
}

const savedFile = <T>(name: string, first: T): Saved<T> => ({
  load: async () => ((await call(`/saved/${name}`)) as T | null) ?? first,
  save: async (next) => {
    await call(`/saved/${name}`, { method: 'PUT', body: JSON.stringify(next) })
  },
})

export const createGithubServices = (): Services => {
  const repos = savedFile<Repo[]>('sources', [])
  const plans = savedFile<Plans>('plan', { teams: [], people: [], periods: [], plans: [] })
  return {
    tracker: createGithubTracker({
      send,
      attach,
      repos: { load: async () => (await repos.load()).filter(isChosen) },
      history: savedFile('history', {}),
      dates: savedFile('dates', {}),
    }),
    sources: createGithubSources(send, repos),
    planStore: createPlanStore({
      load: plans.load,
      update: async (change) => {
        const before = await plans.load()
        await plans.save({ ...before, ...change(before) })
      },
    }),
    today: () => dayOf(new Date()),
  }
}
