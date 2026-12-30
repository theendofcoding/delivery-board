/**
 * The part that is not in the browser: on your computer in `npm run dev`, or on the private server of
 * a team in `npm start`. It passes questions on to GitHub with the `gh` program, which signs them, so
 * this tool never reads a password or a token. It also keeps the plan in files, in a folder that git
 * ignores.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { text as textOf } from 'node:stream/consumers'
import type { Plugin } from 'vite'
import { isNormalizedError, noThrow } from '../../noThrow.ts'

/** Runs the `gh` program with this text as its input. */
const runGh = async (
  options: readonly string[],
  input: string,
  folder?: string,
): Promise<{ answer: string; problem: string; code: number | null }> =>
  new Promise((resolve, reject) => {
    const gh = spawn('gh', options, { cwd: folder })
    let [answer, problem] = ['', '']
    gh.stdout.setEncoding('utf8').on('data', (text: string) => (answer += text))
    gh.stderr.setEncoding('utf8').on('data', (text: string) => (problem += text))
    gh.on('error', reject)
    gh.on('close', (code) => {
      resolve({ answer, problem, code })
    })
    // It can stop before it reads all of it. Then its own words say why.
    gh.stdin.on('error', () => undefined)
    gh.stdin.end(input)
  })

/** With ids of the new kind, because GitHub is replacing the others. */
const askGitHub = async (question: string): Promise<string> => {
  const options = ['api', 'graphql', '-H', 'X-Github-Next-Global-ID: 1', '--input', '-']
  const { answer, problem } = await runGh(options, question)
  // Also when GitHub refuses, it says why in its answer.
  if (answer === '') {
    throw new Error(problem)
  }
  return answer
}

type WithImages = {
  repo: string
  number: number
  part: 'comment' | 'description'
  text: string
  files: { name: string; data: string }[]
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
const isFile = (value: unknown): value is WithImages['files'][number] =>
  isRecord(value) && typeof value.name === 'string' && typeof value.data === 'string'
const isWithImages = (value: unknown): value is WithImages =>
  isRecord(value) &&
  typeof value.repo === 'string' &&
  typeof value.number === 'number' &&
  (value.part === 'comment' || value.part === 'description') &&
  typeof value.text === 'string' &&
  Array.isArray(value.files) &&
  value.files.every((one) => isFile(one))
/** `gh` reads images from files, uploads them, and puts their new address in the text. */
const saveWithImages = async (request: string): Promise<string> => {
  const question: unknown = JSON.parse(request)
  if (!isWithImages(question)) {
    throw new Error('Unknown question')
  }
  const { repo, number, part, text, files } = question
  // Only what `gh` cannot take for an option of its own.
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error('Unknown issue')
  }
  if (files.some(({ name }) => !/^image-\d+\.[a-z]+$/u.test(name))) {
    throw new Error('Unknown file')
  }
  const folder = await mkdtemp(path.join(tmpdir(), 'plankeeper-'))
  const saved = await noThrow(async () => {
    await Promise.all(
      files.map(async ({ name, data }) => writeFile(path.join(folder, name), data, 'base64')),
    )
    const { code, problem } = await runGh(
      [
        'issue',
        part === 'comment' ? 'comment' : 'edit',
        String(number),
        `--repo=${repo}`,
        '--body-file=-',
        ...files.map(({ name }) => `--attach=./${name}`),
      ],
      text,
      folder,
    )
    if (code !== 0) {
      throw new Error(problem)
    }
    return 'null'
  })
  await rm(folder, { recursive: true })
  if (isNormalizedError(saved)) {
    throw saved
  }
  return saved
}

type Handler = (request: IncomingMessage, response: ServerResponse, next: () => void) => void

const handlerFor = (folder: string): Handler => {
  const answerTo = async (request: IncomingMessage): Promise<string> => {
    if (request.url === '/github') {
      return askGitHub(await textOf(request))
    }
    if (request.url === '/images') {
      return saveWithImages(await textOf(request))
    }
    const [, name] = /^\/saved\/([a-z]+)$/u.exec(request.url ?? '') ?? []
    if (name === undefined) {
      throw new Error('Unknown address')
    }
    const file = path.join(folder, `${name}.json`)
    if (request.method === 'GET') {
      const content = await noThrow(async () => readFile(file, 'utf8'))
      if (!isNormalizedError(content)) {
        return content
      }
      if (isRecord(content.cause) && content.cause.code === 'ENOENT') {
        return 'null'
      }
      throw content
    }
    // In two steps, so that a file is never half written. Two saves can come at once.
    const draft = `${file}.${randomUUID()}`
    await mkdir(folder, { recursive: true })
    await writeFile(draft, await textOf(request))
    await rename(draft, file)
    return 'null'
  }
  return (request, response, next) => {
    if (!/^\/(?:github|images|saved\/)/u.test(request.url ?? '')) {
      next()
      return
    }
    const respond = (status: number, text: string): void => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(text)
    }
    // Another website that is open in the same browser must not use this. Browsers only say where a
    // question comes from over HTTPS, or on your own computer.
    if (request.headers['sec-fetch-site'] !== 'same-origin') {
      respond(403, 'null')
      return
    }
    const reply = async (): Promise<void> => {
      const answer = await noThrow(async () => answerTo(request))
      if (isNormalizedError(answer)) {
        respond(500, JSON.stringify(String(answer.cause)))
      } else {
        respond(200, answer)
      }
    }
    void reply()
  }
}

const FOLDER = path.join('.data', 'github')

export const githubServer = (folder = FOLDER): Plugin => ({
  name: 'github',
  apply: 'serve',
  configureServer: ({ middlewares }) => {
    middlewares.use(handlerFor(folder))
  },
})

/** Gives everyone who can reach it the same page and the same plan. It asks nobody who they are. */
export const teamServer = (page: string, folder = FOLDER): Server => {
  const handle = handlerFor(folder)
  return createServer((request, response) => {
    handle(request, response, () => {
      const isPage = /^\/(?:\?.*)?$/u.test(request.url ?? '')
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        // A browser looks for a new version each time.
        'cache-control': 'no-cache',
        // Another website must not show the board inside its own page, and trick people into clicks.
        'content-security-policy': "frame-ancestors 'none'",
      }
      if (isPage) {
        response.writeHead(200, headers).end(page)
      } else {
        response.writeHead(404).end()
      }
    })
  })
}
