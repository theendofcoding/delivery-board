import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createGithubServices } from './adapters/github/services.ts'
import { createSampleServices } from './adapters/sample/services.ts'
import './style.css'
import { App } from './ui/App.tsx'

const root = document.getElementById('app')
if (!root) throw new Error('Missing #app element')

/** The part that asks GitHub only runs in `npm run dev`. */
const isGithub = import.meta.env.DEV && !new URLSearchParams(window.location.search).has('sample')

createRoot(root).render(
  <StrictMode>
    {isGithub ? (
      <App services={createGithubServices()} sampleHref="?sample" />
    ) : (
      <App services={createSampleServices()} notice="Sample data" />
    )}
  </StrictMode>,
)
