import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { githubServer } from './src/adapters/github/server.ts'

// One readable HTML file, so the same build can be a page on a website or a Claude artifact.
export default defineConfig({
  plugins: [react(), viteSingleFile(), githubServer()],
  build: { minify: false },
})
