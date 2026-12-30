/**
 * Texts that were typed and not saved, so that closing an issue does not lose them, and comments that
 * were just changed. They last as long as the page.
 */
import { useSyncExternalStore } from 'react'
import type { NewImage } from '../ports.ts'

const drafts = new Map<string, string>()

/** The keys of a project or an issue. Each starts with its id, and a space. */
export const commentKey = (id: string): string => `${id} comment`
/** For a comment that is there already. */
export const editKey = (id: string, commentId: string): string => `${id} edit ${commentId}`
export const hasEdits = (id: string): boolean =>
  [...drafts].some(([key]) => key.startsWith(editKey(id, '')))
export const descriptionKey = (id: string): string => `${id} description`

export const draftOf = (key: string): string | undefined => drafts.get(key)
/** Without a text, or with the one it started from, there is nothing to keep. */
export const keepDraft = (key: string, text: string, saved = ''): void => {
  if (text.trim() === saved.trim()) {
    drafts.delete(key)
  } else {
    drafts.set(key, text)
  }
}
export const forgetDraft = (key: string): void => {
  drafts.delete(key)
}
/**
 * Takes away those of a project or an issue that is gone. The answer brings them back, once: after
 * that, someone can have written on.
 */
export const takeDrafts = (id: string): (() => void) => {
  const taken = [...drafts].filter(([key]) => key.startsWith(`${id} `))
  for (const [key] of taken) {
    drafts.delete(key)
  }
  return () => {
    for (const [key, text] of taken.splice(0)) {
      drafts.set(key, text)
    }
  }
}
export const forgetDrafts = (): void => {
  drafts.clear()
  changes = []
}
export const hasDrafts = (): boolean => drafts.size > 0

/**
 * A comment that someone edited, or checked an item of. The new text shows at once, on every page,
 * until the comments are asked for again after it was saved. `key` is the `editKey` of the comment,
 * and `savedAt` is in milliseconds since the page opened.
 */
type Change = { key: string; text: string; savedAt: number }
let changes: readonly Change[] = []
const watchers = new Set<() => void>()
const setChanges = (next: readonly Change[]): void => {
  changes = next
  for (const watch of watchers) {
    watch()
  }
}
const watchChanges = (watch: () => void) => {
  watchers.add(watch)
  return () => {
    watchers.delete(watch)
  }
}
/** The text of a comment, from the one that the tracker gave when it was asked at this moment. */
export const useLatest = (key: string, loaded: { text: string; askedAt: number }): string =>
  useSyncExternalStore(
    watchChanges,
    () => changes.findLast((one) => one.key === key && one.savedAt > loaded.askedAt)?.text,
  ) ?? loaded.text
/** Shows this text while it is being saved. The answer is for when that is over. */
export const showChange = (key: string, text: string): ((isSaved: boolean) => void) => {
  const mine: Change = { key, text, savedAt: Infinity }
  setChanges([...changes, mine])
  return (isSaved) => {
    setChanges(
      isSaved
        ? changes.map((one) => (one === mine ? { ...mine, savedAt: performance.now() } : one))
        : changes.filter((one) => one !== mine),
    )
  }
}

const files = new Map<string, File>()

/** Gives an image that someone has just chosen an address that works on this page. */
export const addressFor = (file: File): string => {
  const address = URL.createObjectURL(file)
  files.set(address, file)
  return address
}
export const newImagesIn = (text: string): NewImage[] =>
  [...files]
    .filter(([address]) => text.includes(address))
    .map(([address, file]) => ({ address, file }))
