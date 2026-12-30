import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, request, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { text as textOf } from 'node:stream/consumers'
import { createServer as createViteServer, type ViteDevServer } from 'vite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { githubServer, teamServer } from './server.ts'

type Answer = { status: number | undefined; text: string }

const portOf = (server: Server): number => {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('It does not listen')
  }
  return address.port
}
const listen = async (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

let folder: string
let vite: ViteDevServer
let devServer: Server
beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'board-'))
  vite = await createViteServer({
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [githubServer(folder)],
  })
  devServer = createServer(vite.middlewares)
  await listen(devServer)
})
afterAll(async () => {
  devServer.close()
  await vite.close()
  await rm(folder, { recursive: true })
})

/** Asks the server for something, as a page from this site or another one. */
const ask = async (address: string, site: string | undefined, body?: string): Promise<Answer> => {
  // Not with `fetch`, which would take the dots out of an address.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const options = {
      port: portOf(devServer),
      host: '127.0.0.1',
      path: address,
      method: body === undefined ? 'GET' : 'PUT',
      headers: site === undefined ? {} : { 'sec-fetch-site': site },
    }
    request(options, resolve).on('error', reject).end(body)
  })
  return { status: response.statusCode, text: await textOf(response) }
}

it('only answers its own page', async () => {
  expect(await ask('/saved/plan', 'same-origin')).toStrictEqual({ status: 200, text: 'null' })
  for (const site of ['cross-site', 'same-site', 'none', undefined]) {
    expect(await ask('/saved/plan', site)).toStrictEqual({ status: 403, text: 'null' })
    expect(await ask('/github', site)).toStrictEqual({ status: 403, text: 'null' })
  }
})

it('only gives its own files, and leaves the rest to the app', async () => {
  expect(await ask('/saved/../package', 'same-origin')).toMatchObject({ status: 500 })
  const { status, text } = await ask('/src/main.tsx', 'same-origin')
  expect(status).toBe(200)
  expect(text).toMatch('createRoot')
})

it('keeps what it is given, also twice at once', async () => {
  const save = async (): Promise<Answer> => ask('/saved/history', 'same-origin', '{"1":[]}')
  await Promise.all([save(), save()])
  expect(await ask('/saved/history', 'same-origin')).toStrictEqual({
    status: 200,
    text: '{"1":[]}',
  })
  expect(await ask('/saved/plan', 'same-origin')).toStrictEqual({ status: 200, text: 'null' })
})

it('gives a team its page and its plan', async () => {
  const server = teamServer('<h1>Board</h1>', folder)
  await listen(server)
  const port = portOf(server)
  const page = await fetch(`http://127.0.0.1:${port}/`)
  expect(page.headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
  const get = async (address: string, headers = {}): Promise<(string | number)[]> => {
    const response = await fetch(`http://127.0.0.1:${port}${address}`, { headers })
    return [response.status, await response.text()]
  }
  expect(await get('/')).toStrictEqual([200, '<h1>Board</h1>'])
  expect(await get('/?sample')).toStrictEqual([200, '<h1>Board</h1>'])
  expect(await get('/package.json')).toStrictEqual([404, ''])
  expect(await get('/saved/plan')).toStrictEqual([403, 'null'])
  expect(await get('/saved/plan', { 'sec-fetch-site': 'same-origin' })).toStrictEqual([200, 'null'])
  server.close()
})

it('gives images to the gh program as files, and removes them', async () => {
  // A program that writes down what it gets, in place of the real one.
  const bin = await mkdtemp(path.join(tmpdir(), 'bin-'))
  const log = path.join(bin, 'log')
  const program = [
    '#!/bin/sh',
    `{ pwd; for one in "$@"; do echo "$one"; done; cat; echo; cat ./image-1.png; } > '${log}'`,
  ]
  await writeFile(path.join(bin, 'gh'), program.join('\n'))
  await chmod(path.join(bin, 'gh'), 0o755)
  vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`)
  const files = [{ name: 'image-1.png', data: btoa('pixels') }]
  const question = { repo: 'acme/shop', number: 7, part: 'comment', text: '![a](./image-1.png)' }
  const send = async (fields: object): Promise<Answer> =>
    ask('/images', 'same-origin', JSON.stringify({ ...question, files, ...fields }))

  expect(await send({})).toStrictEqual({ status: 200, text: 'null' })
  const [where = '', ...lines] = (await readFile(log, 'utf8')).split('\n')
  expect(lines).toStrictEqual([
    'issue',
    'comment',
    '7',
    '--repo=acme/shop',
    '--body-file=-',
    '--attach=./image-1.png',
    '![a](./image-1.png)',
    'pixels',
  ])
  await expect(readFile(path.join(where, 'image-1.png'))).rejects.toThrow('ENOENT')

  // Nothing that could be another file, or an option.
  const name = '../image-1.png'
  expect(await send({ files: [{ name, data: '' }] })).toMatchObject({ status: 500 })
  expect(await send({ number: '--help' })).toMatchObject({ status: 500 })
  expect(await send({ number: -1 })).toMatchObject({ status: 500 })

  await writeFile(path.join(bin, 'gh'), '#!/bin/sh\necho "unknown flag: --attach" >&2; exit 1')
  const { text } = await send({})
  expect(text).toMatch('unknown flag')
  vi.unstubAllEnvs()
  await rm(bin, { recursive: true })
})
