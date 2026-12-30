import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createGithubServices } from './adapters/github/services.ts'
import { createSampleServices } from './adapters/sample/services.ts'
import './style.css'
import { App } from './ui/App.tsx'

const root = document.querySelector('#app')
if (!root) {
  throw new Error('Missing #app element')
}

/** Only `npm run dev` and `npm start` have the part that asks GitHub. */
const hasServer = import.meta.env.DEV || import.meta.env.MODE === 'server'
/** Built with `--mode demo`: the copy on the website of the book, which has a page about this tool. */
const isWebsiteDemo = import.meta.env.MODE === 'demo'
const isGithub = hasServer && !new URLSearchParams(globalThis.location.search).has('sample')

createRoot(root).render(
  <StrictMode>
    {isGithub ? (
      <App services={createGithubServices()} sampleHref="?sample" />
    ) : (
      <App
        services={createSampleServices()}
        notice={
          <>
            Sample data, not saved.{' '}
            <span>
              <a
                href="https://github.com/theendofcoding/plankeeper"
                target="_blank"
                rel="noreferrer"
              >
                Get the code
              </a>
              {isWebsiteDemo && (
                <>
                  {' · '}
                  <a href="/plankeeper">What is this?</a>
                </>
              )}
            </span>
          </>
        }
      />
    )}
  </StrictMode>,
)
