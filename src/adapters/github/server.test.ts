import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { githubServer, teamServer } from './server.ts'

type Handler = (request: unknown, response: unknown, next: () => void) => void

let folder: string
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'board-'))
})
afterAll(() => rm(folder, { recursive: true }))

/** Asks the server for something, as a page from this site or another one. */
const ask = async (url: string, site: string | undefined, body?: string) => {
  const use = vi.fn<(handler: Handler) => void>()
  const { configureServer } = githubServer(folder)
  if (typeof configureServer !== 'function') throw new Error('Nothing to start')
  // Only this part of a server is in use.
  const server = { middlewares: { use } } as unknown as ViteDevServer
  await configureServer.call({} as ThisParameterType<typeof configureServer>, server)
  return new Promise<{ status: number; text: string } | 'next'>((resolve) => {
    const response = {
      writeHead: (status: number) => ({
        end: (text: string) => {
          resolve({ status, text })
        },
      }),
    }
    const request = Object.assign(Readable.from([Buffer.from(body ?? '')]), {
      url,
      method: body === undefined ? 'GET' : 'PUT',
      headers: { 'sec-fetch-site': site },
    })
    use.mock.calls[0]?.[0](request, response, () => {
      resolve('next')
    })
  })
}

it('only answers its own page', async () => {
  expect(await ask('/saved/plan', 'same-origin')).toEqual({ status: 200, text: 'null' })
  for (const site of ['cross-site', 'same-site', 'none', undefined]) {
    expect(await ask('/saved/plan', site)).toEqual({ status: 403, text: 'null' })
    expect(await ask('/github', site)).toEqual({ status: 403, text: 'null' })
  }
})

it('only gives its own files, and leaves the rest to the app', async () => {
  expect(await ask('/saved/../package', 'same-origin')).toMatchObject({ status: 500 })
  expect(await ask('/src/main.tsx', 'same-origin')).toBe('next')
})

it('keeps what it is given, also twice at once', async () => {
  const save = (text: string) => ask('/saved/history', 'same-origin', text)
  await Promise.all([save('{"1":[]}'), save('{"1":[]}')])
  expect(await ask('/saved/history', 'same-origin')).toEqual({ status: 200, text: '{"1":[]}' })
  expect(await ask('/saved/plan', 'same-origin')).toEqual({ status: 200, text: 'null' })
})

it('gives a team its page and its plan', async () => {
  const server = teamServer('<h1>Board</h1>', folder)
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  const { port } = server.address() as AddressInfo
  const page = await fetch(`http://127.0.0.1:${port}/`)
  expect(page.headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
  const get = async (path: string, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers })
    return [response.status, await response.text()]
  }
  expect(await get('/')).toEqual([200, '<h1>Board</h1>'])
  expect(await get('/?sample')).toEqual([200, '<h1>Board</h1>'])
  expect(await get('/package.json')).toEqual([404, ''])
  expect(await get('/saved/plan')).toEqual([403, 'null'])
  expect(await get('/saved/plan', { 'sec-fetch-site': 'same-origin' })).toEqual([200, 'null'])
  server.close()
})

it('gives images to the gh program as files, and removes them', async () => {
  // A program that writes down what it gets, in place of the real one.
  const bin = await mkdtemp(join(tmpdir(), 'bin-'))
  const log = join(bin, 'log')
  const program = [
    '#!/bin/sh',
    `{ pwd; for one in "$@"; do echo "$one"; done; cat; echo; cat ./image-1.png; } > '${log}'`,
  ]
  await writeFile(join(bin, 'gh'), program.join('\n'))
  await chmod(join(bin, 'gh'), 0o755)
  vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`)
  const files = [{ name: 'image-1.png', data: btoa('pixels') }]
  const request = { repo: 'acme/shop', number: 7, part: 'comment', text: '![a](./image-1.png)' }
  const send = (fields: object) =>
    ask('/images', 'same-origin', JSON.stringify({ ...request, files, ...fields }))

  expect(await send({})).toEqual({ status: 200, text: 'null' })
  const [where = '', ...lines] = (await readFile(log, 'utf8')).split('\n')
  expect(lines).toEqual([
    'issue',
    'comment',
    '7',
    '--repo=acme/shop',
    '--body-file=-',
    '--attach=./image-1.png',
    '![a](./image-1.png)',
    'pixels',
  ])
  await expect(readFile(join(where, 'image-1.png'))).rejects.toThrow('ENOENT')

  // Nothing that could be another file, or an option.
  const name = '../image-1.png'
  expect(await send({ files: [{ name, data: '' }] })).toMatchObject({ status: 500 })
  expect(await send({ number: '--help' })).toMatchObject({ status: 500 })

  await writeFile(join(bin, 'gh'), '#!/bin/sh\necho "unknown flag: --attach" >&2; exit 1')
  const { text } = (await send({})) as { text: string }
  expect(text).toMatch('unknown flag')
  vi.unstubAllEnvs()
  await rm(bin, { recursive: true })
})
