/**
 * Texts are Markdown, which GitHub and Linear keep as it is. An adapter for Jira has to turn it into
 * Jira's own format and back. So the editor only has what all of them know.
 */
import { Code } from '@tiptap/extension-code'
import { Image } from '@tiptap/extension-image'
import { Link } from '@tiptap/extension-link'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Selection } from '@tiptap/extensions'
import { Node as EditorNode, type Mark, DOMParser as Reader } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import {
  type Attributes,
  type Extensions,
  getSchema,
  InputRule,
  type JSONContent,
  Node,
} from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import MarkdownIt, { type Token } from 'markdown-it'
import { MarkdownSerializer } from 'prosemirror-markdown'

/** The address that an image has in the text, for when someone copies it from the screen. */
export const ADDRESS = 'data-address'
/** On the link that opens an image. */
export const ZOOM = 'data-zoom'
/** What GitHub hides, such as the notes of a template. The editor shows it, and readers do not. */
const NOTE = 'data-note'

/** What can tag someone. Whether it does is for the tracker to say. */
export const TAG = /(?<![\w@/.-])@\w+(?:-+\w+)*/gu
/** Nobody is tagged in code, or in a link. */
export const canTag = (place: EditorNode | null, marks: readonly Mark[]): boolean =>
  place?.type.spec.code !== true &&
  marks.every(({ type }) => type.spec.code !== true && type.name !== 'link')

const Note = Node.create({
  name: 'note',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    text: {
      parseHTML: (element: HTMLElement) => element.getAttribute(NOTE),
      renderHTML: ({ text }: { text?: string }) => ({ [NOTE]: text }),
    },
  }),
  parseHTML: () => [{ tag: `span[${NOTE}]` }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes],
})

/** Typed after a bullet, "[ ]" makes that one item a check. The library only knows it on its own. */
const checkRule = new InputRule({
  find: /^\[([ x])\]\s$/iu,
  handler: ({ state, range, match }) => {
    const [, sign] = match
    const { tr, schema, selection } = state
    const { $from } = selection
    const list = $from.node(-2)
    if ($from.depth < 3 || list.type.name !== 'bulletList' || $from.index(-1) > 0) {
      return null
    }
    const [start, at] = [$from.before(-2), $from.index(-2)]
    tr.delete(range.from, range.to)
    const item = tr.doc.resolve(range.from).node(-1)
    const all = list.children
    const listOf = (items: readonly EditorNode[]): EditorNode[] =>
      items.length === 0 ? [] : [list.type.create(list.attrs, items)]
    const check = schema.nodes.taskItem?.create({ checked: sign !== ' ' }, item.content)
    const checks = check && schema.nodes.taskList?.create(null, check)
    if (!checks) {
      return null
    }
    const before = listOf(all.slice(0, at))
    tr.replaceWith(start, start + tr.doc.resolve(range.from).node(-2).nodeSize, [
      ...before,
      checks,
      ...listOf(all.slice(at + 1)),
    ])
    // The start of the text of the item.
    const place = start + (before[0]?.nodeSize ?? 0) + 3
    tr.setSelection(TextSelection.create(tr.doc, place))
    return undefined
  },
})

/** `urlOf` says where to show an image from. The text keeps the address it has in the tracker. */
export const formatting = (urlOf: (address: string) => string): Extensions => [
  // Markdown has no underline.
  StarterKit.configure({ link: false, underline: false, code: false }),
  Link.extend({
    addInputRules: () => [
      new InputRule({
        find: /(?<!!)\[([^[\]]+)\]\((https?:\/\/[^\s)]+)\)$/u,
        handler: ({ state, range, match }) => {
          const [, text = '', href = ''] = match
          const { tr, schema } = state
          const link = schema.mark('link', { href })
          tr.replaceWith(range.from, range.to, schema.text(text, [link])).removeStoredMark(link)
        },
      }),
    ],
    // How a link looks and opens is not for the text of someone else to say.
    addAttributes() {
      const inherited: Attributes = this.parent?.() ?? {}
      return Object.fromEntries(
        Object.entries(inherited).map(([name, one]) => [
          name,
          name === 'href' || name === 'title' ? one : { ...one, parseHTML: () => null },
        ]),
      )
    },
    // Around an image on the screen, a link only opens it.
    parseHTML() {
      const rules = this.parent?.() ?? []
      return rules.map((rule) =>
        rule.tag === undefined ? rule : { ...rule, tag: `${rule.tag}:not([${ZOOM}])` },
      )
    },
  }).configure({
    openOnClick: false,
    // "README.md" is a file, and not a website.
    shouldAutoLink: (url) => /^https?:/u.test(url),
    HTMLAttributes: { target: '_blank', rel: 'noreferrer' },
  }),
  // Also inside a link, or in bold.
  Code.extend({ excludes: '' }),
  Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        src: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute(ADDRESS) ?? element.getAttribute('src'),
          renderHTML: ({ src }: { src?: string }) => ({ src: urlOf(src ?? ''), [ADDRESS]: src }),
        },
      }
    },
  }).configure({ inline: true }),
  TableKit,
  TaskList,
  TaskItem.extend({
    addInputRules() {
      return [checkRule, ...(this.parent?.() ?? [])]
    },
  }).configure({ nested: true }),
  Note,
  // Keeps the chosen words marked while someone types the address of their link.
  Selection,
]

const schema = getSchema(formatting((address) => address))

/** Line breaks count, as they do in the issues of GitHub. */
const html = new MarkdownIt({ html: true, breaks: true, linkify: true })
// Only whole addresses, and not every word with a dot.
html.linkify.set({ fuzzyLink: false, fuzzyEmail: false })
// An address stays as someone wrote it.
html.normalizeLink = (address) => address
html.normalizeLinkText = (address) => address

/** An item can still be empty. */
const CHECK = /^\[[ x]\](?: |$)/iu
const isCheck = (text: Token | undefined): boolean =>
  text?.type === 'inline' && CHECK.test(text.content)
html.core.ruler.after('inline', 'checklists', ({ tokens }) => {
  const lists: { list: Token; items: { item: Token; text: Token | undefined }[] }[] = []
  tokens.forEach((token, index) => {
    if (token.type.endsWith('_list_open')) {
      lists.push({ list: token, items: [] })
    }
    // After an item comes its paragraph, and then its text.
    if (token.type === 'list_item_open') {
      lists.at(-1)?.items.push({ item: token, text: tokens[index + 2] })
    }
    if (!token.type.endsWith('_list_close')) {
      return
    }
    const { list, items = [] } = lists.pop() ?? {}
    if (items.every(({ text }) => !isCheck(text))) {
      return
    }
    // GitHub also has checks in a list with numbers, or next to other items. The editor does not.
    if (token.type !== 'bullet_list_close' || items.some(({ text }) => !isCheck(text))) {
      list?.attrSet('data-mixed', '')
      return
    }
    list?.attrSet('data-type', 'taskList')
    for (const { item, text } of items) {
      item.attrSet('data-type', 'taskItem')
      item.attrSet('data-checked', String(text?.content.startsWith('[ ]') !== true))
      const first = text?.children?.[0]
      if (first) {
        first.content = first.content.replace(CHECK, '')
      }
    }
  })
})
/** With these, a page hides the text that follows, such as in "Set the <title> of the page". */
const HIDING =
  /<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext|template|noscript|object)[\s/>])/giu
html.renderer.rules.html_inline = (tokens, index) =>
  (tokens[index]?.content ?? '')
    .replaceAll(
      /<!--[\s\S]*?-->/gu,
      (note) => `<span ${NOTE}="${html.utils.escapeHtml(note)}"></span>`,
    )
    .replaceAll(HIDING, '&lt;')
html.renderer.rules.html_block = html.renderer.rules.html_inline

const pageOf = (text: string): string =>
  // The last line of code ends here, and does not start another one.
  html.render(text).replaceAll('\n</code></pre>', '</code></pre>')

export const documentOf = (text: string): EditorNode =>
  Reader.fromSchema(schema).parse(new DOMParser().parseFromString(pageOf(text), 'text/html').body)

/** The library's own type for this is `any`. */
const isContent = (value: unknown): value is JSONContent =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
export const fromMarkdown = (text: string): JSONContent => {
  const content: unknown = documentOf(text).toJSON()
  if (!isContent(content)) {
    throw new Error('A text came out of the reader without its content.')
  }
  return content
}

/** A link that shows its own address. After a letter, it is only a link with its brackets. */
const isBare = (link: Mark, parent: EditorNode, index: number): boolean => {
  const { text } = parent.child(index)
  const before = index === 0 ? '' : (parent.child(index - 1).text ?? '')
  const isAlone = index + 1 === parent.childCount || !link.isInSet(parent.child(index + 1).marks)
  return text === link.attrs.href && /^https?:/u.test(text ?? '') && !/\w$/u.test(before) && isAlone
}
let isBareNow = false
let isInTable = false

type Writer = ConstructorParameters<typeof MarkdownSerializer>[0][string]
/** Right after another list, the other sign starts a new one. Markdown has no empty lines to part them. */
const signOf = (parent: EditorNode, index: number): string => {
  const isEmpty = ({ type, content }: EditorNode): boolean =>
    type.name === 'paragraph' && content.size === 0
  const last = parent.children.findLastIndex((one, at) => at < index && !isEmpty(one))
  const isAfterList = last !== -1 && /^(?:bullet|task)List$/u.test(parent.child(last).type.name)
  return isAfterList && signOf(parent, last) === '-' ? '*' : '-'
}
/** So that a text reads as it was typed. The library leaves "__tests__" and "1) a" as they are. */
const escapeIn = (state: Parameters<Writer>[0], text: string, isStart: boolean): string => {
  const escaped = state
    .esc(text, isStart)
    .replaceAll(/(?:\\?_){2,}/gu, (run) => run.replaceAll('\\', '').replaceAll('_', '\\_'))
  return isStart ? escaped.replace(/^(\s*\d+)\)/u, '$1\\)') : escaped
}
/** A sign with nothing after it would turn the line above it into a heading. */
const leaveLine: (...args: Parameters<Writer>) => void = (state, node) => {
  if (node.firstChild?.textContent === '' && node.firstChild.childCount === 1) {
    state.write('')
  }
}
const items: Writer = (state, node) => {
  state.renderContent(node)
}
/** One more than inside the code, with a space when there are any. */
const ticksAround = ({ text = '' }: EditorNode): [open: string, close: string] => {
  const lengths = (text.match(/`+/gu) ?? []).map(({ length }) => length)
  const ticks = '`'.repeat(Math.max(0, ...lengths) + 1)
  return lengths.length === 0 ? [ticks, ticks] : [`${ticks} `, ` ${ticks}`]
}
type ImageFields = { src: string } & Record<'alt' | 'title' | 'width' | 'height', string | null>
/** The library turns a text that looks like a number into one. */
const fieldOf = ({ attrs }: EditorNode, name: keyof ImageFields): string | null =>
  attrs[name] === null || attrs[name] === undefined ? null : String(attrs[name])
export const imageFieldsOf = (image: EditorNode): ImageFields => ({
  src: fieldOf(image, 'src') ?? '',
  alt: fieldOf(image, 'alt'),
  title: fieldOf(image, 'title'),
  width: fieldOf(image, 'width'),
  height: fieldOf(image, 'height'),
})

/** How many columns a row covers, with its merged cells. */
const columnsOf = (row: EditorNode): number =>
  row.children.reduce((sum, { attrs }) => sum + Number(attrs.colspan), 0)

const writer = new MarkdownSerializer(
  {
    paragraph: (state, node) => {
      state.renderInline(node)
      state.closeBlock(node)
    },
    heading: (state, node) => {
      state.write(`${'#'.repeat(Number(node.attrs.level))} `)
      state.renderInline(node, false)
      state.closeBlock(node)
    },
    blockquote: (state, node) => {
      state.wrapBlock('> ', null, node, () => {
        state.renderContent(node)
      })
    },
    codeBlock: (state, node) => {
      // Longer than any fence inside the code.
      const lengths = (node.textContent.match(/`{3,}/gu) ?? []).map(({ length }) => length + 1)
      const fence = '`'.repeat(Math.max(3, ...lengths))
      state.write(`${fence}${String(node.attrs.language ?? '')}\n`)
      state.text(node.textContent, false)
      state.write('\n')
      state.write(fence)
      state.closeBlock(node)
    },
    bulletList: (state, node, parent, index) => {
      leaveLine(state, node, parent, index)
      state.renderList(node, '  ', () => `${signOf(parent, index)} `)
    },
    taskList: (state, node, parent, index) => {
      state.renderList(node, '  ', (at) => {
        const sign = node.child(at).attrs.checked === true ? '[x]' : '[ ]'
        return `${signOf(parent, index)} ${sign} `
      })
    },
    orderedList: (state, node, parent, index) => {
      leaveLine(state, node, parent, index)
      const start = Number(node.attrs.start)
      const width = String(start + node.childCount - 1).length + 2
      state.renderList(node, ' '.repeat(width), (at) => `${start + at}. `.padEnd(width))
    },
    listItem: items,
    taskItem: items,
    horizontalRule: (state, node) => {
      state.write('---')
      state.closeBlock(node)
    },
    hardBreak: (state) => {
      state.write(isInTable ? '<br>' : '\n')
    },
    image: (state, node) => {
      const { src, alt, title, width, height } = imageFieldsOf(node)
      if (width === null && height === null) {
        const words = title === null ? '' : ` "${title.replaceAll('"', '\\"')}"`
        const address = src.replaceAll(/[()]/gu, '\\$&')
        state.write(`![${state.esc(alt ?? '')}](${address}${words})`)
        return
      }
      // As GitHub writes it, to keep the size.
      const fields = Object.entries({ width, height, alt, title, src }).filter(
        ([, value]) => value !== null,
      )
      state.write(
        `<img ${fields.map(([name, value]) => `${name}="${html.utils.escapeHtml(String(value))}"`).join(' ')} />`,
      )
    },
    note: (state, { attrs }) => {
      state.write(String(attrs.text))
    },
    table: (state, node) => {
      isInTable = true
      // Markdown has no merged cells. Without its empty ones, a row would lose what is below them.
      const width = Math.max(...node.children.map((row) => columnsOf(row)))
      node.forEach((row, _, index) => {
        const signs: string[] = []
        row.forEach((cell) => {
          const align: unknown = cell.attrs.align
          const left = align === 'left' || align === 'center' ? ':' : '-'
          signs.push(`${left}-${align === 'right' || align === 'center' ? ':' : '-'}`)
          state.write('| ')
          let isFirst = true
          // A cell of a website can have lists, which leave their lines here.
          cell.descendants((part) => {
            if (!part.isTextblock) {
              return true
            }
            if (!isFirst) {
              state.write('<br>')
            }
            isFirst = false
            state.renderInline(part, false)
            return false
          })
          state.write(` ${'|  '.repeat(Number(cell.attrs.colspan) - 1)}`)
        })
        state.write(`${'|  '.repeat(width - columnsOf(row))}|`)
        while (signs.length < width) {
          signs.push('---')
        }
        state.ensureNewLine()
        if (index > 0) {
          return
        }
        state.write(`| ${signs.join(' | ')} |`)
        state.ensureNewLine()
      })
      isInTable = false
      state.closeBlock(node)
    },
    text: (state, { text = '' }, parent, index) => {
      const isStart =
        index === 0
          ? parent.type.name === 'paragraph'
          : parent.child(index - 1).type.name === 'hardBreak'
      // Every second part is an address, and its signs mean nothing else.
      text.split(/(https?:\/\/[^\s<>]+)/u).forEach((part, at) => {
        const written = at % 2 === 1 ? part : escapeIn(state, part, isStart && at === 0)
        state.text(
          isInTable ? written.replaceAll('|', '\\|').replaceAll('\n', '<br>') : written,
          false,
        )
      })
    },
  },
  {
    bold: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
    italic: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    code: {
      open: (_, _mark, parent, index) => ticksAround(parent.child(index))[0],
      close: (_, _mark, parent, index) => ticksAround(parent.child(index - 1))[1],
      escape: false,
    },
    link: {
      open: (_, link, parent, index) => {
        isBareNow = isBare(link, parent, index)
        return isBareNow ? '' : '['
      },
      close: (_, { attrs }) =>
        isBareNow ? '' : `](${String(attrs.href).replaceAll(/[()"]/gu, '\\$&')})`,
      mixable: true,
    },
  },
  {
    hardBreakNodeName: 'hardBreak',
    // What would turn into a tag, or into another sign.
    escapeExtraCharacters: /<(?=[a-z/!?])|&(?=#?\w+;)/giu,
  },
)

export const toMarkdown = (content: JSONContent): string =>
  writer.serialize(EditorNode.fromJSON(schema, content), { tightLists: true }).trim()

/** The space around a tag, and the paragraphs in a list, make no difference on screen. */
const looksOf = (text: string): string =>
  pageOf(text)
    .split(/(<pre>[\s\S]*?<\/pre>)/u)
    .map((part, index) =>
      // In code, every space counts.
      index % 2 === 1
        ? part
        : part
            .replaceAll(/<img ([^>]*?)\/?>/gu, (_, fields: string) => {
              const each = (fields.match(/[\w-]+="[^"]*"/gu) ?? []).filter(
                (one) => one !== 'alt=""',
              )
              return `<img ${each.toSorted((one, other) => one.localeCompare(other)).join(' ')}>`
            })
            // Bold around a link, or in it.
            .replaceAll(/<(strong|em|s)>(<a [^>]*>)([^<]*)<\/a><\/\1>/gu, '$2<$1>$3</$1></a>')
            .replaceAll(/<\/?p>/gu, ' ')
            .replaceAll(/\s+/gu, ' ')
            .replaceAll(/ ?(<[^>]*>) ?/gu, '$1')
            .trim(),
    )
    .join('')
/**
 * Formulas, footnotes, quotes such as "[!NOTE]", addresses on a line of their own, and an address right before
 * the end of what is formatted. They would turn into something else without a sign.
 */
const ONLY_GITHUB = /^\s*\$\$|\[\^|^\s*>\s*\[!|^\s*\[[^\]]+\]:|https?:\/\/\S+(?:~~|_)(?!\S)/mu

/** The items of a list can have any spaces before them. */
const indentedLines = (text: string): number =>
  text.match(/^[ \t]+(?![ \t]|[-*+] |\d+[.)] )/gmu)?.length ?? 0

/**
 * Whether the spaces at the start of its lines mean more than Markdown knows, as in code, settings, or
 * the lines of an error.
 */
export const isCode = (text: string): boolean =>
  indentedLines(text) > indentedLines(toMarkdown(fromMarkdown(text)))

export const hasImages = (text: string): boolean => /!\[|<img/u.test(text)

/** Whether a text comes out of the editor as it went in. If not, someone changes it as Markdown. */
export const canEdit = (text: string): boolean => {
  if (ONLY_GITHUB.test(text)) {
    return false
  }
  const after = toMarkdown(fromMarkdown(text))
  return looksOf(after) === looksOf(text) && toMarkdown(fromMarkdown(after)) === after
}

const checksOf = (text: string): string[] => pageOf(text).match(/data-checked="\w+"/gu) ?? []

/**
 * Checks one item of a checklist, or unchecks it. They count from 0, in the order of the text. It
 * changes nothing else, so it also works for a text that the editor would change.
 */
export const withChecked = (text: string, index: number, isChecked: boolean): string => {
  const wanted = checksOf(text).with(index, `data-checked="${isChecked}"`).join(',')
  const sign = isChecked ? '[x]' : '[ ]'
  const changed = [...text.matchAll(/\[[ x]\]/giu)].map(
    (found) => text.slice(0, found.index) + sign + text.slice(found.index + 3),
  )
  // The same sign can be in code, or in the middle of a line.
  return changed.find((one) => checksOf(one).join(',') === wanted) ?? text
}
