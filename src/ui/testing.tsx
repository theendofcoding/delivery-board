/** Uses the whole app the way a person does, with the sample data. */
import { act, cleanup, render, screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/react'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { createSampleServices } from '../adapters/sample/services.ts'
import { type PlannedProject, planProjects } from '../core/model.ts'
import { allPeriods } from '../core/periods.ts'
import type { Services } from '../ports.ts'
import { App } from './App.tsx'
import { forgetDrafts } from './drafts.ts'
import { fromMarkdown } from './formatting.ts'

export const TODAY = '2026-03-31'

/** The one of the browser, also while a test has a clock of its own. */
const startTimer = setTimeout

export let services: Services

export const open = async (hash: string, heading: string): Promise<UserEvent> => {
  globalThis.location.hash = hash
  // A browser starts a new link without a state. The one of the tests keeps the last.
  globalThis.history.replaceState(null, '')
  render(<App services={services} notice="Test" />)
  await screen.findByRole('heading', { level: 1, name: heading })
  return userEvent.setup()
}

/** Writes in a visual editor, after what is there. The test browser cannot type in one. */
export const write = async (label: string, text: string): Promise<void> => {
  const { editor } = await screen.findByLabelText<HTMLElement & { editor?: Editor }>(label)
  if (!editor) {
    throw new Error(`${label} is not a visual editor`)
  }
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, fromMarkdown(text))
  })
}

/** Types in a visual editor, where the cursor is, as someone who is in it. */
export const typeIn = async (label: string, text: string): Promise<void> => {
  const field = await screen.findByLabelText<HTMLElement & { editor?: Editor }>(label)
  const { editor } = field
  if (!editor) {
    throw new Error(`${label} is not a visual editor`)
  }
  act(() => {
    field.focus()
    editor.view.dispatch(editor.state.tr.insertText(text))
  })
}

/** An answer that a slow tracker gives once `finish` is called. */
export const slowAnswer = (): { answer: Promise<void>; finish: () => void } => {
  let finish = (): void => undefined
  const answer = new Promise<void>((resolve) => {
    finish = resolve
  })
  return {
    answer,
    finish: () => {
      finish()
    },
  }
}

/** Lets real time pass, for what should not have happened after it. */
export const pause = async (milliseconds: number): Promise<void> => {
  await act(async () => {
    await new Promise<void>((resolve) => {
      startTimer(resolve, milliseconds)
    })
  })
}

/** The first of a list that has to have one. */
export const firstOf = <Item,>(items: readonly Item[]): Item => {
  const [first] = items
  if (first === undefined) {
    throw new Error('The list is empty')
  }
  return first
}

export const allProjects = async (): Promise<PlannedProject[]> => {
  const plan = await services.planStore.load()
  const { periods } = allPeriods(plan.teams, plan.periods, services.today())
  return planProjects(await services.tracker.load(), { ...plan, periods })
}

export const projectCalled = async (title: string): Promise<PlannedProject> => {
  const projects = await allProjects()
  const found = projects.find(({ project }) => project.title === title)
  if (!found) {
    throw new Error(`No project called ${title}`)
  }
  return found
}

/** Call it once in each file: it starts every test with fresh sample data. */
export const setUp = (): void => {
  beforeAll(() => {
    // The test browser has no popovers and no size observer.
    HTMLElement.prototype.showPopover = vi.fn()
    HTMLElement.prototype.hidePopover = vi.fn()
    Range.prototype.getClientRects = () => {
      const rects = [new DOMRect()]
      return Object.assign(rects, { item: (index: number) => rects[index] ?? null })
    }
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
      },
    )
    vi.stubGlobal('scrollTo', vi.fn())
  })

  beforeEach(() => {
    services = createSampleServices(() => TODAY)
    globalThis.localStorage.clear()
    // They last as long as the page, and so as all the tests in a file.
    forgetDrafts()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
}
