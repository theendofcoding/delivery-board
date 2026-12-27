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
import { join } from 'node:path'
import type { Plugin } from 'vite'

const bodyOf = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString()
}

/** Runs the `gh` program with this text as its input. */
const runGh = (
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
  if (answer === '') throw new Error(problem)
  return answer
}

type WithImages = {
  repo: string
  number: number
  part: 'comment' | 'description'
  text: string
  files: { name: string; data: string }[]
}
/** `gh` reads images from files, uploads them, and puts their new address in the text. */
const saveWithImages = async (request: string): Promise<string> => {
  const { repo, number, part, text, files } = JSON.parse(request) as WithImages
  // Only what `gh` cannot take for an option of its own.
  if (!Number.isInteger(number) || number < 1) throw new Error('Unknown issue')
  if (files.some(({ name }) => !/^image-\d+\.[a-z]+$/.test(name))) throw new Error('Unknown file')
  const folder = await mkdtemp(join(tmpdir(), 'delivery-board-'))
  try {
    await Promise.all(files.map(({ name, data }) => writeFile(join(folder, name), data, 'base64')))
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
    if (code !== 0) throw new Error(problem)
    return 'null'
  } finally {
    await rm(folder, { recursive: true })
  }
}

type Handler = (request: IncomingMessage, response: ServerResponse, next: () => void) => void

const handlerFor = (folder: string): Handler => {
  const answerTo = async (request: IncomingMessage): Promise<string> => {
    if (request.url === '/github') return askGitHub(await bodyOf(request))
    if (request.url === '/images') return saveWithImages(await bodyOf(request))
    const [, name] = /^\/saved\/([a-z]+)$/.exec(request.url ?? '') ?? []
    if (name === undefined) throw new Error('Unknown address')
    const file = join(folder, `${name}.json`)
    if (request.method === 'GET') {
      return readFile(file, 'utf8').catch((reason: unknown) => {
        if ((reason as NodeJS.ErrnoException).code === 'ENOENT') return 'null'
        throw reason
      })
    }
    // In two steps, so that a file is never half written. Two saves can come at once.
    const draft = `${file}.${randomUUID()}`
    await mkdir(folder, { recursive: true })
    await writeFile(draft, await bodyOf(request))
    await rename(draft, file)
    return 'null'
  }
  return (request, response, next) => {
    if (!/^\/(github|images|saved\/)/.test(request.url ?? '')) {
      next()
      return
    }
    const respond = (status: number, text: string) => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(text)
    }
    // Another website that is open in the same browser must not use this. Browsers only say where a
    // question comes from over HTTPS, or on your own computer.
    if (request.headers['sec-fetch-site'] !== 'same-origin') {
      respond(403, 'null')
      return
    }
    answerTo(request).then(
      (text) => {
        respond(200, text)
      },
      (reason: unknown) => {
        respond(500, JSON.stringify(String(reason)))
      },
    )
  }
}

const FOLDER = join('.data', 'github')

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
      const isPage = /^\/(\?.*)?$/.test(request.url ?? '')
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        // A browser looks for a new version each time.
        'cache-control': 'no-cache',
        // Another website must not show the board inside its own page, and trick people into clicks.
        'content-security-policy': "frame-ancestors 'none'",
      }
      if (isPage) response.writeHead(200, headers).end(page)
      else response.writeHead(404).end()
    })
  })
}
