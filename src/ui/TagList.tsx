/** Tags people in a text with `@`: the list to choose from, and how a tag looks in the editor. */
import { closeHistory } from '@tiptap/pm/history'
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { type Editor, Extension } from '@tiptap/react'
import {
  type ReactElement,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { type Person, plain, type Team } from '../core/model.ts'
import { isNormalizedError, noThrow } from '../noThrow.ts'
import { canTag, TAG } from './formatting.ts'
import { peopleCount, teamFirst } from './parts.tsx'
import { elementWithId } from './route.ts'
import type { Workspace } from './useWorkspace.ts'

/** A longer list is quicker to narrow down than to read. */
const MAX_SHOWN = 8
/** Someone who types does not need an answer to every letter. */
const PAUSE_MS = 200

/** `rest` counts the letters right after the cursor. */
type Typed = { from: number; text: string; rest: number }
/** Not in the middle of a word, as in an email address. */
const TYPED = /(?<![\p{L}\p{N}_@/.-])@([\p{L}\p{N}_-]*)$/u

/** `@`, and the start of a name, right before the cursor. */
const typedIn = ({ state, view }: Editor): Typed | null => {
  const { $from, empty } = state.selection
  if (!empty || !canTag($from.parent, $from.marks()) || !view.hasFocus()) {
    return null
  }
  const before = $from.parent.textBetween(0, $from.parentOffset, null, ' ')
  const text = TYPED.exec(before)?.[1]
  if (text === undefined) {
    return null
  }
  const [rest = ''] = /^[\p{L}\p{N}_-]*/u.exec($from.nodeAfter?.text ?? '') ?? []
  return { from: $from.pos - text.length - 1, text, rest: rest.length }
}

/** By any of their names, or their whole handle. "Marie-Ève" is one name, and Ève is too. */
const isMatch = ({ name, handle }: Person, text: string): boolean => {
  const whole = `${plain(name)} ${plain(handle ?? '')}`
  const words = [...whole.split(/\s+/u), ...whole.split(/[^\p{L}\p{N}]+/u)]
  return words.some((word) => word.startsWith(plain(text)))
}

const known = new PluginKey<ReadonlySet<string>>('tags')
/** Marks the tags of these people, and of those who are chosen from the list. */
export const tagMarks = (handles: readonly string[]): Extension =>
  Extension.create({
    name: 'tagMarks',
    addProseMirrorPlugins: () => [
      new Plugin<ReadonlySet<string>>({
        key: known,
        state: {
          init: () => new Set(handles),
          apply: (tr, before) => {
            const added: unknown = tr.getMeta(known)
            return typeof added === 'string' ? new Set([...before, added]) : before
          },
        },
        props: {
          decorations: (state) => {
            const found: Decoration[] = []
            state.doc.descendants((node, start, parent) => {
              if (node.text === undefined || !canTag(parent, node.marks)) {
                return
              }
              for (const { 0: tag, index } of node.text.matchAll(TAG)) {
                if (known.getState(state)?.has(tag.slice(1)) !== true) {
                  continue
                }
                const from = start + index
                found.push(Decoration.inline(from, from + tag.length, { class: 'tag' }))
              }
            })
            return DecorationSet.create(state.doc, found)
          },
        },
      }),
    ],
  })

/** The editor has the focus, so it passes on its keys. The answer is whether the list used one. */
export type ListKeys = { onKeyDown: (event: KeyboardEvent) => boolean }

export const TagList = ({
  ref,
  editor,
  team,
  workspace: { people, tracker },
}: {
  ref: Ref<ListKeys>
  editor: Editor
  team: Team
  workspace: Workspace
}): ReactElement => {
  const id = useId()
  /** `others` counts the letters after the cursor that were there before the `@`, as a word of their own. */
  const [typed, setTyped] = useState<(Typed & { others: number }) | null>(null)
  /** People without any work here, whom the tracker has found. */
  const [met, setMet] = useState<{ asked: string; person: Person }[]>([])
  const [active, setActive] = useState(0)
  /** Where someone closed the list. It stays closed for that `@`. */
  const closedRef = useRef<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  /** The `@` that has the list above it. */
  const aboveRef = useRef<number | null>(null)

  useEffect(() => {
    const follow = ({ transaction }: { transaction: Transaction }): void => {
      const next = typedIn(editor)
      if (next?.from !== closedRef.current) {
        closedRef.current = null
      }
      const isClosed = closedRef.current !== null
      setActive(0)
      setTyped((last) => {
        if (isClosed || next === null) {
          return null
        }
        if (last?.from === next.from) {
          return { ...next, others: last.others }
        }
        // It opens for someone who types a name, and not for a click next to one that is there, or a
        // change in the middle of it.
        const isNew = transaction.docChanged && (next.rest === 0 || next.text === '')
        return isNew ? { ...next, others: next.rest } : null
      })
    }
    const close = (): void => {
      setTyped(null)
    }
    editor.on('transaction', follow)
    editor.on('blur', close)
    return () => {
      editor.off('transaction', follow)
      editor.off('blur', close)
    }
  }, [editor])

  const text = typed?.text ?? ''
  useEffect(() => {
    if (text === '') {
      return
    }
    const look = async (): Promise<void> => {
      const found = await noThrow(async () => tracker.findPeople(text))
      if (isNormalizedError(found)) {
        console.error(found.cause)
        return
      }
      setMet((before) => [...before, ...found.map((person) => ({ asked: text, person }))])
    }
    const pause = setTimeout(() => void look(), PAUSE_MS)
    return () => {
      clearTimeout(pause)
    }
  }, [tracker, text])

  const others = met.map(({ person }) => person)
  const all = new Map([...teamFirst(people, team), ...others].map((one) => [one.id, one]))
  // The tracker can know them by something else, such as another part of their handle.
  const isFound = ({ id: one }: Person): boolean =>
    met.some(({ asked, person }) => asked === text && person.id === one)
  const taggable = typed === null ? [] : [...all.values()].filter(({ handle }) => handle !== null)
  // Those that only the tracker finds come later, so they come last. The first one can be chosen by then.
  const shown = [
    ...taggable.filter((one) => isMatch(one, text)),
    ...taggable.filter((one) => !isMatch(one, text) && isFound(one)),
  ].slice(0, MAX_SHOWN)
  const count = shown.length
  const isShown = count > 0
  const idOf = (one: Person): string => `${id}-${one.id}`
  const activeId = shown[active] && idOf(shown[active])

  const choose = ({ handle }: Person): void => {
    if (typed === null || handle === null) {
      return
    }
    const end = typed.from + handle.length + 1
    editor
      .chain()
      .command(({ tr }) => {
        // Undo takes back the choice, and not also what was typed before it.
        closeHistory(tr)
        // Someone can be back in the middle of the name.
        const rest = Math.max(0, typed.rest - typed.others)
        tr.insertText(`@${handle}`, typed.from, tr.selection.to + rest)
        // Someone types on after it.
        const isApart = tr.doc.resolve(end).nodeAfter?.text?.startsWith(' ') === true
        if (!isApart) {
          tr.insertText(' ', end)
        }
        tr.setSelection(TextSelection.create(tr.doc, end + 1)).setMeta(known, handle)
        return true
      })
      .run()
  }
  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      const { key, isComposing, metaKey, ctrlKey, altKey, shiftKey } = event
      // That saves the text.
      if (key === 'Enter' && (metaKey || ctrlKey)) {
        setTyped(null)
      }
      if (!isShown || isComposing || metaKey || ctrlKey || altKey || shiftKey) {
        return false
      }
      const step = { ArrowUp: -1, ArrowDown: 1 }[key]
      const chosen = key === 'Enter' || key === 'Tab' ? shown[active] : undefined
      if (step !== undefined) {
        setActive((active + step + count) % count)
      } else if (chosen) {
        choose(chosen)
      } else if (key === 'Escape') {
        closedRef.current = typed?.from ?? null
        setTyped(null)
      } else {
        return false
      }
      // Not the text, or the dialog around it.
      event.preventDefault()
      return true
    },
  }))

  useLayoutEffect(() => {
    // Above everything, because a dialog would cut it off.
    if (isShown) {
      listRef.current?.showPopover()
    }
  }, [isShown])
  useLayoutEffect(() => {
    const list = listRef.current
    if (!typed || !list) {
      return
    }
    const place = (): void => {
      const { left, top, bottom } = editor.view.coordsAtPos(typed.from)
      // The keyboard of a phone covers a part of the window.
      const { offsetTop, height } = window.visualViewport ?? {
        offsetTop: 0,
        height: window.innerHeight,
      }
      const above = top - offsetTop
      const below = offsetTop + height - bottom
      list.style.maxHeight = ''
      const needed = list.offsetHeight + 8
      // It stays on its side when it gets shorter, and leaves it only for more room.
      const isAbove =
        aboveRef.current === typed.from
          ? above >= Math.min(needed, below)
          : below < Math.min(needed, above)
      aboveRef.current = isAbove ? typed.from : null
      list.style.maxHeight = `${Math.min(list.offsetHeight, (isAbove ? above : below) - 8)}px`
      const most = document.documentElement.clientWidth - list.offsetWidth - 8
      list.style.left = `${Math.max(8, Math.min(left, most))}px`
      list.style.top = `${isAbove ? top - list.offsetHeight - 4 : bottom + 4}px`
    }
    place()
    const follow = ({ target }: Event): void => {
      // Its own scrolling moves nothing.
      if (target !== list) {
        place()
      }
    }
    window.addEventListener('scroll', follow, { capture: true })
    window.visualViewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', follow, { capture: true })
      window.visualViewport?.removeEventListener('resize', place)
    }
  }, [editor, typed, count])
  useEffect(() => {
    if (activeId === undefined) {
      return
    }
    const { dom } = editor.view
    dom.setAttribute('aria-controls', id)
    dom.setAttribute('aria-activedescendant', activeId)
    elementWithId(activeId)?.scrollIntoView({ block: 'nearest' })
    return () => {
      dom.removeAttribute('aria-controls')
      dom.removeAttribute('aria-activedescendant')
    }
  }, [editor, id, activeId])

  return (
    <>
      <p className="unseen" role="status">
        {isShown ? `${peopleCount(count)} to tag. Choose with the arrow keys and Enter.` : ''}
      </p>
      {isShown && (
        <div
          ref={listRef}
          popover="manual"
          className="found tag-list"
          id={id}
          role="listbox"
          aria-label="People to tag"
          tabIndex={-1}
          onMouseDown={(event) => {
            // Keeps the focus in the text, also for the scrollbar.
            event.preventDefault()
          }}
        >
          {shown.map((one, index) => (
            <button
              key={one.id}
              type="button"
              tabIndex={-1}
              id={idOf(one)}
              role="option"
              aria-selected={index === active}
              onPointerMove={() => {
                setActive(index)
              }}
              onClick={() => {
                choose(one)
              }}
            >
              <b>{one.name}</b>
              {one.handle !== one.name && <small>{one.handle}</small>}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
