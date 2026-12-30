import { TextSelection } from '@tiptap/pm/state'
import {
  type ChainedCommands,
  type Editor,
  EditorContent,
  useEditor,
  useEditorState,
} from '@tiptap/react'
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { Team } from '../core/model.ts'
import type { NewImage } from '../ports.ts'
import { addressFor, draftOf, forgetDraft, keepDraft, newImagesIn } from './drafts.ts'
import { canEdit, formatting, fromMarkdown, isCode, toMarkdown } from './formatting.ts'
import { Icon } from './Icon.tsx'
import { type ListKeys, TagList, tagMarks } from './TagList.tsx'
import type { Outcome, Workspace } from './useWorkspace.ts'

type Tool = {
  name: string
  /** How to do it with the keyboard, after Ctrl, or Command on a Mac. */
  keys?: string
  lines: string
  isOn?: (editor: Editor) => boolean
  use: (editor: Editor) => void
}

const TOOLS: Tool[] = [
  {
    name: 'Bold',
    keys: 'B',
    lines: 'M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8',
    isOn: (editor) => editor.isActive('bold'),
    use: (editor) => editor.chain().focus().toggleBold().run(),
  },
  {
    name: 'Italic',
    keys: 'I',
    lines: 'M19 4h-9M14 20H5M15 4 9 20',
    isOn: (editor) => editor.isActive('italic'),
    use: (editor) => editor.chain().focus().toggleItalic().run(),
  },
  {
    name: 'Code',
    keys: 'E',
    lines: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
    isOn: (editor) => editor.isActive('code'),
    use: (editor) => editor.chain().focus().toggleCode().run(),
  },
  {
    name: 'Heading',
    lines: 'M6 12h12M6 20V4M18 20V4',
    isOn: (editor) => editor.isActive('heading'),
    use: (editor) => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    name: 'List',
    lines: 'M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13',
    isOn: (editor) => editor.isActive('bulletList'),
    use: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    name: 'Numbered list',
    lines:
      'M11 5h10M11 12h10M11 19h10M4 4h1v5M4 9h2M6.5 20H3.4c0-1 2.6-1.9 2.6-3.5a1.5 1.5 0 0 0-2.6-1',
    isOn: (editor) => editor.isActive('orderedList'),
    use: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    name: 'Checklist',
    lines: 'M13 5h8M13 12h8M13 19h8m-18-2 2 2 4-4M3 7l2 2 4-4',
    isOn: (editor) => editor.isActive('taskList'),
    use: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    name: 'Quote',
    lines: 'M17 5H3M21 12H8M21 19H8M3 12v7',
    isOn: (editor) => editor.isActive('blockquote'),
    use: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    name: 'Block of code',
    lines: 'M3 3h18v18H3zM10 9l-3 3 3 3M14 9l3 3-3 3',
    isOn: (editor) => editor.isActive('codeBlock'),
    use: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
]
/** From here, someone types on after the link. */
const leaveLink = (chain: ChainedCommands): ChainedCommands =>
  chain.command(({ tr }) => {
    tr.setSelection(TextSelection.create(tr.doc, tr.selection.to))
    const link = tr.doc.type.schema.marks.link
    if (link) {
      tr.removeStoredMark(link)
    }
    return true
  })

/** Types the sign that tags someone, which opens the list of people. */
const startTag = (editor: Editor): void => {
  editor.view.focus()
  const { $to } = editor.state.selection
  const isApart = /^$|[\s(]$/u.test($to.parent.textBetween(0, $to.parentOffset, null, ' '))
  // After the chosen words, and not in their place. Nobody is tagged in a link.
  leaveLink(editor.chain())
    .insertContent(isApart ? '@' : ' @')
    .run()
}

const TAG_SOMEONE = 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8'
const LINK =
  'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'
const IMAGE = 'M3 3h18v18H3zM11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M21 15l-5-5L6 21'

const imagesOf = (data: DataTransfer | null): File[] =>
  [...(data?.files ?? [])].filter(({ type }) => type.startsWith('image/'))

/** Each image gets a line of its own. */
const insertImages = (editor: Editor, files: readonly File[]): void => {
  editor.commands.focus()
  for (const file of files) {
    if (editor.state.selection.$from.parent.content.size > 0) {
      editor.commands.splitBlock()
    }
    const alt = file.name.replace(/\.\w+$/u, '')
    editor
      .chain()
      .setImage({ src: addressFor(file), alt })
      .splitBlock()
      .run()
  }
}

type KeyPress = Pick<globalThis.KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>
const hasModifier = ({ metaKey, ctrlKey }: KeyPress): boolean => metaKey || ctrlKey
const isSaveKey = (press: KeyPress): boolean => press.key === 'Enter' && hasModifier(press)

/** A click on a tool leaves the cursor in the text. */
const keepFocus = (event: MouseEvent): void => {
  event.preventDefault()
}

/** In a toolbar, Tab goes past it, and the arrows go from button to button. */
const goSideways = (event: KeyboardEvent<HTMLElement>): void => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
  if (step === undefined || !(event.target instanceof HTMLButtonElement)) {
    return
  }
  const buttons = [...event.currentTarget.querySelectorAll('button')]
  buttons.at((buttons.indexOf(event.target) + step) % buttons.length)?.focus()
}

const Toolbar = ({
  editor,
  canAddImages,
  isSaving,
  isLinking,
  setIsLinking,
}: {
  editor: Editor
  canAddImages: boolean
  isSaving: boolean
  /** Whether the address of a link has the place of the tools. */
  isLinking: boolean
  setIsLinking: (isLinking: boolean) => void
}): ReactElement => {
  const fileRef = useRef<HTMLInputElement>(null)
  const on = useEditorState({
    editor,
    selector: ({ editor: now }) => ({
      names: TOOLS.filter(({ isOn }) => isOn?.(now) === true).map(({ name }) => name),
      isCode: now.isActive('code') || now.isActive('codeBlock'),
      href: now.isActive('link') ? String(now.getAttributes('link').href) : null,
    }),
  })
  if (isLinking) {
    const link = (href: string): void => {
      setIsLinking(false)
      const change = editor.chain().focus().extendMarkRange('link')
      if (href === '') {
        change.unsetLink().run()
      } else {
        const whole = /^(?:\w+:\/\/|mailto:)/u.test(href) ? href : `https://${href}`
        const address = whole.replaceAll(' ', '%20')
        // Without a selection there is nothing to click, so the address is the text.
        if (editor.state.selection.empty && on.href === null) {
          const linked = change.insertContent({
            type: 'text',
            text: address,
            marks: [{ type: 'link', attrs: { href: address } }],
          })
          leaveLink(linked).run()
        } else {
          leaveLink(change.setLink({ href: address })).run()
        }
      }
    }
    return (
      <div className="tools">
        <input
          aria-label="Web address of the link"
          placeholder="Web address"
          defaultValue={on.href ?? ''}
          ref={(input) => input?.focus()}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape') {
              return
            }
            // Not the dialog around it, or its form.
            event.preventDefault()
            event.stopPropagation()
            if (event.key === 'Enter') {
              link(event.currentTarget.value.trim())
            } else {
              setIsLinking(false)
              editor.commands.focus()
            }
          }}
        />
        <button
          type="button"
          className="quiet"
          onMouseDown={keepFocus}
          onClick={(event) => {
            const input = event.currentTarget.previousElementSibling
            if (input instanceof HTMLInputElement) {
              link(input.value.trim())
            }
          }}
        >
          {on.href === null ? 'Add link' : 'Save link'}
        </button>
        {on.href !== null && (
          <button
            type="button"
            className="quiet"
            onMouseDown={keepFocus}
            onClick={() => {
              link('')
            }}
          >
            Remove link
          </button>
        )}
        <button
          type="button"
          aria-label="Back to the tools"
          title="Back to the tools"
          onMouseDown={keepFocus}
          onClick={() => {
            setIsLinking(false)
            editor.commands.focus()
          }}
        >
          <Icon lines="M18 6 6 18M6 6l12 12" />
        </button>
      </div>
    )
  }
  return (
    <div
      className="tools"
      role="toolbar"
      aria-label="Formatting"
      inert={isSaving}
      onKeyDown={goSideways}
      onMouseDown={keepFocus}
    >
      {TOOLS.map(({ name, keys, lines, use }, index) => (
        <button
          key={name}
          type="button"
          tabIndex={index === 0 ? 0 : -1}
          aria-label={name}
          title={keys === undefined ? name : `${name} (Ctrl or ⌘ ${keys})`}
          aria-pressed={on.names.includes(name)}
          onClick={() => {
            use(editor)
          }}
        >
          <Icon lines={lines} />
        </button>
      ))}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Link"
        title="Link (Ctrl or ⌘ K)"
        aria-pressed={on.href !== null}
        onClick={() => {
          setIsLinking(true)
        }}
      >
        <Icon lines={LINK} />
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label="Tag someone"
        title="Tag someone. You can also type @"
        // Not `disabled`: a click on that would take the focus out of the text.
        aria-disabled={on.isCode}
        onClick={() => {
          if (!on.isCode) {
            startTag(editor)
          }
        }}
      >
        <Icon lines={TAG_SOMEONE} />
      </button>
      {canAddImages && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Image"
            title="Image. You can also paste one, or drop it here"
            onClick={() => fileRef.current?.click()}
          >
            <Icon lines={IMAGE} />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={({ currentTarget }) => {
              insertImages(editor, [...(currentTarget.files ?? [])])
              // So that the same one can be chosen again.
              currentTarget.value = ''
            }}
          />
        </>
      )}
    </div>
  )
}

/**
 * Where someone writes a description or a comment. It looks as it will, and saves Markdown. A text
 * that would not come out of it as it went in is edited as Markdown instead.
 */
export const TextEditor = ({
  label,
  name,
  hint,
  draftKey,
  text = '',
  action,
  imageUrls,
  tagged,
  team,
  workspace,
  canAddImages = true,
  canBeEmpty = false,
  isFocused = false,
  isReused = false,
  onSave,
  onLeft,
  onCancel,
}: {
  label: string
  /** For a message that leads to this field. */
  name?: string
  /** What it says while it is empty. */
  hint?: string
  draftKey: string
  /** What is saved now. */
  text?: string
  /** What the button says. Without it, the form around this has one. */
  action?: string
  imageUrls?: Record<string, string>
  /** Who the tracker says is tagged in it. */
  tagged?: readonly string[]
  /** Whom someone can tag, and who comes first. */
  team: Team
  workspace: Workspace
  canAddImages?: boolean
  /** Whether someone can save it without any text. */
  canBeEmpty?: boolean
  isFocused?: boolean
  /** Whether it is there for the next text after a save. */
  isReused?: boolean
  /** Whether it was saved. If not, the draft stays. */
  onSave?: (text: string, images: NewImage[]) => Promise<Outcome>
  /** It was not saved, and by then someone had closed the issue. The draft is there. */
  onLeft?: () => void
  /** With what was typed, if that is lost now. */
  onCancel?: (lost: string | null) => void
}): ReactElement => {
  /** Someone else can change it meanwhile, which is not something to save here. */
  const [base] = useState(text)
  const [start] = useState(() => draftOf(draftKey) ?? text)
  const [isPlain, setIsPlain] = useState(() => !canEdit(start))
  const [content] = useState(() => (isPlain || start === '' ? null : fromMarkdown(start)))
  const [now, setNow] = useState(start)
  const [isSaving, setIsSaving] = useState(false)
  const [isLinking, setIsLinking] = useState(false)
  // Once open, it stays open. A click somewhere else would miss when everything moves up.
  const [isOpen, setIsOpen] = useState(isFocused)
  const [hasRefused, setHasRefused] = useState(false)
  const plainRef = useRef<HTMLTextAreaElement>(null)
  /** What comes out of the editor when nothing changed, which can have other signs for a list. */
  const [unchanged] = useState(() => (isPlain ? base : toMarkdown(fromMarkdown(base))))
  const ref = useRef<HTMLDivElement>(null)
  /** Its button too, which can be below the end of a dialog. */
  const showAll = (): void => {
    ref.current?.scrollIntoView({ block: 'nearest' })
  }
  const change = (written: string): void => {
    const next = written === unchanged ? base : written
    keepDraft(draftKey, next, base)
    setNow(next)
  }
  const listRef = useRef<ListKeys>(null)
  const [extensions] = useState(() => [
    ...formatting((address) => imageUrls?.[address] ?? address),
    tagMarks([...(tagged ?? []), ...workspace.people.flatMap(({ handle }) => handle ?? [])]),
  ])
  const addImages = (images: File[]): void => {
    if (canAddImages) {
      insertImages(editor, images)
    } else {
      setHasRefused(true)
    }
  }
  const editor = useEditor({
    extensions,
    content,
    // Not for signs in a single line, where "__init__" is a name.
    enablePasteRules: ['link'],
    autofocus: isFocused && !isPlain ? 'end' : false,
    editorProps: {
      handleKeyDown: (_, event) => {
        if (isSaveKey(event)) {
          saveOrSubmit()
          return true
        }
        if (event.key.toLowerCase() !== 'k' || !hasModifier(event)) {
          return false
        }
        event.preventDefault()
        setIsLinking(true)
        return true
      },
      handleDOMEvents: {
        // The editor would keep Escape from the dialog, which closes.
        keydown: (_, event) => listRef.current?.onKeyDown(event) === true || event.key === 'Escape',
      },
      handlePaste: (_, { clipboardData }) => {
        const images = imagesOf(clipboardData)
        const plain = clipboardData?.getData('text/plain') ?? ''
        const page = clipboardData?.getData('text/html') ?? ''
        // VS Code also gives the text in its colors, and says what it is.
        const isFromFile = clipboardData
          ?.getData('vscode-editor-data')
          .includes('"mode":"markdown"')
        // Text from an editor or an AI is often Markdown.
        const isMarkdown =
          (page === '' || isFromFile === true) &&
          /\n|\]\(https?:/u.test(plain) &&
          !editor.isActive('codeBlock')
        // A spreadsheet, or a document, adds a picture of its text.
        const hasText = page !== '' && plain.trim() !== ''
        if (!hasText && images.length > 0) {
          addImages(images)
        } else if (isMarkdown && isCode(plain)) {
          const code = { type: 'codeBlock', content: [{ type: 'text', text: plain.trimEnd() }] }
          editor.commands.insertContent(code)
          // What does not fit is no Markdown, such as "<b" in a text.
        } else if (isMarkdown && canEdit(plain)) {
          const { content: blocks = [] } = fromMarkdown(plain)
          // It goes on in the line where the cursor is.
          const isLine = blocks.length === 1 && blocks[0]?.type === 'paragraph'
          editor.commands.insertContent(isLine ? (blocks[0]?.content ?? []) : blocks)
        } else {
          return false
        }
        return true
      },
      handleDrop: (view, event, _, isMoved) => {
        const images = imagesOf(event.dataTransfer)
        // An image of this text can be a file too.
        if (isMoved || images.length === 0) {
          return false
        }
        event.preventDefault()
        const place = view.posAtCoords({ left: event.clientX, top: event.clientY })
        // After the paragraph, and not in the middle of a word.
        if (place) {
          editor.commands.setTextSelection(view.state.doc.resolve(place.pos).end())
        }
        addImages(images)
        return true
      },
      attributes: {
        'aria-label': label,
        'aria-multiline': 'true',
        'aria-autocomplete': 'list',
        role: 'textbox',
        class: 'formatted',
        ...(name !== undefined && { name }),
      },
    },
    onCreate: ({ editor: current }) => {
      if (!isFocused) {
        current.commands.setTextSelection(current.state.doc.content.size)
      }
      // The end of a long text is out of sight for someone who was reading its start.
      else if (current.view.dom.scrollHeight > current.view.dom.clientHeight) {
        current.commands.focus('start')
      }
    },
    onUpdate: ({ editor: current }) => {
      change(toMarkdown(current.getJSON()))
      showAll()
    },
    onFocus: () => {
      setIsLinking(false)
    },
  })
  // Its tools come with the first click, and they are only there now.
  useEffect(() => {
    if (isOpen && (isFocused || ref.current?.contains(document.activeElement) === true)) {
      ref.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [isOpen, isFocused])
  // What someone types now would not be in what is saved.
  useEffect(() => {
    editor.setEditable(!isSaving, false)
  }, [editor, isSaving])
  useEffect(() => {
    const whole = ref.current
    const open = (): void => {
      setIsOpen(true)
    }
    whole?.addEventListener('focusin', open)
    // An image has no height before.
    const grow = (): void => {
      if (whole?.contains(document.activeElement) === true) {
        whole.scrollIntoView({ block: 'nearest' })
      }
    }
    whole?.addEventListener('load', grow, true)
    return () => {
      whole?.removeEventListener('focusin', open)
      whole?.removeEventListener('load', grow, true)
    }
  }, [])
  useEffect(() => {
    const field = plainRef.current
    if (!isFocused || !field) {
      return
    }
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
  }, [isFocused])
  /** Puts the cursor back after a save, unless the person is somewhere else by now. */
  const goOn = (): void => {
    editor.setEditable(true, false)
    const { activeElement, body } = document
    if (activeElement !== body && ref.current?.contains(activeElement) !== true) {
      return
    }
    editor.commands.focus()
    // What was sent is above it now, and can push its button out of sight.
    requestAnimationFrame(showAll)
  }
  const save = (): void => {
    if (!onSave || isSaving || !canSave) {
      return
    }
    setIsSaving(true)
    // Closing the issue now does not say that this is not saved.
    forgetDraft(draftKey)
    void onSave(now, newImagesIn(now)).then((outcome) => {
      setIsSaving(false)
      if (outcome !== 'saved') {
        keepDraft(draftKey, now, base)
        if (editor.isDestroyed) {
          onLeft?.()
        }
        // For another try.
        else {
          goOn()
        }
      }
      // It is gone when someone closed the issue meanwhile.
      else if (isReused && !editor.isDestroyed) {
        editor.commands.clearContent()
        setNow('')
        setIsPlain(false)
        // For the next one.
        goOn()
      }
    })
  }
  const isSame = now.trim() === base.trim()
  const canSave = !isSame && (canBeEmpty || now.trim() !== '')
  /** Without a button of its own, it is part of a form. */
  const saveOrSubmit = (): void => {
    if (onSave) {
      save()
    } else {
      ref.current?.closest('form')?.requestSubmit()
    }
  }
  return (
    <div
      ref={ref}
      role="group"
      className="editor"
      data-open={isOpen || !isSame ? true : undefined}
      // Next to the text, such as on the tools. The text takes what falls on it.
      onDrop={(event) => {
        const images = imagesOf(event.dataTransfer)
        const isTaken = event.isDefaultPrevented() || editor.view.dragging !== null
        if (isTaken || isPlain || isSaving || images.length === 0) {
          return
        }
        event.preventDefault()
        addImages(images)
      }}
    >
      {isPlain ? (
        <>
          <textarea
            aria-label={label}
            name={name}
            defaultValue={start}
            rows={6}
            readOnly={isSaving}
            ref={plainRef}
            onChange={(event) => {
              change(event.target.value)
            }}
            onKeyDown={(event) => {
              if (isSaveKey(event)) {
                saveOrSubmit()
              }
            }}
          />
          <small>
            This is its Markdown, because it has formatting that this editor does not know.
          </small>
        </>
      ) : (
        <>
          <EditorContent editor={editor} data-hint={now === '' ? hint : undefined} />
          <TagList ref={listRef} editor={editor} team={team} workspace={workspace} />
          <Toolbar
            editor={editor}
            canAddImages={canAddImages}
            isSaving={isSaving}
            isLinking={isLinking}
            setIsLinking={setIsLinking}
          />
        </>
      )}
      {hasRefused && <small role="alert">To add an image, write a new comment.</small>}
      {/* Next to the address of a link, they would seem to be about the link. */}
      {action !== undefined && !isLinking && (
        <div className="actions">
          <button type="button" className="primary" disabled={isSaving || !canSave} onClick={save}>
            {isSaving ? 'Saving…' : action}
          </button>
          {onCancel && isOpen && (
            <button
              type="button"
              className="quiet"
              disabled={isSaving}
              onClick={() => {
                forgetDraft(draftKey)
                onCancel(isSame ? null : now)
              }}
            >
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  )
}
