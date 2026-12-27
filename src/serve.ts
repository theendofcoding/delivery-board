/** For `npm start`: the private server of a team. README.md says what it needs around it. */
import { readFile } from 'node:fs/promises'
import { teamServer } from './adapters/github/server.ts'

const { PORT = '3100', HOST = '127.0.0.1' } = process.env

teamServer(await readFile('dist/server/index.html', 'utf8')).listen(Number(PORT), HOST, () => {
  console.info(`Delivery Board: http://${HOST}:${PORT}`)
})
