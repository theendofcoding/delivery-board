/**
 * Texts are Markdown, which GitHub and Linear keep as it is. An adapter for Jira has to turn it into
 * Jira's own format and back. So the editor only has what all of them know.
 */
import Code from '@tiptap/extension-code'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Selection } from '@tiptap/extensions'
import { DOMParser as Reader, Node as Doc, type Mark } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { getSchema, InputRule, Node, type Extensions, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import MarkdownIt from 'markdown-it'
import { MarkdownSerializer } from 'prosemirror-markdown'

/** The address that an image has in the text, for when someone copies it from the screen. */
export const ADDRESS = 'data-address'
/** On the link that opens an image. */
export const ZOOM = 'data-zoom'
/** What GitHub hides, such as the notes of a template. The editor shows it, and readers do not. */
const NOTE = 'data-note'

/** What can tag someone. Whether it does is for the tracker to say. */
export const TAG = /(?<![\w@/.-])@\w+(?:-+\w+)*/g
/** Nobody is tagged in code, or in a link. */
export const canTag = (place: Doc | null, marks: readonly Mark[]): boolean =>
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
  find: /^\[([ xX])\]\s$/,
  handler: ({ state, range, match: [, sign] }) => {
    const { tr, schema, selection } = state
    const { $from } = selection
    const list = $from.node(-2)
    if ($from.depth < 3 || list.type.name !== 'bulletList' || $from.index(-1) > 0) return null
    const [start, at] = [$from.before(-2), $from.index(-2)]
    tr.delete(range.from, range.to)
    const item = tr.doc.resolve(range.from).node(-1)
    const all = list.children
    const listOf = (items: readonly Doc[]) =>
      items.length === 0 ? [] : [list.type.create(list.attrs, items)]
    const check = schema.nodes.taskItem?.create({ checked: sign !== ' ' }, item.content)
    const checks = check && schema.nodes.taskList?.create(null, check)
    if (!checks) return null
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
    addInputRules() {
      return [
        new InputRule({
          find: /(?<!!)\[([^[\]]+)\]\((https?:\/\/[^\s)]+)\)$/,
          handler: ({ state, range, match: [, text = '', href = ''] }) => {
            state.tr
              .replaceWith(
                range.from,
                range.to,
                state.schema.text(text, [this.type.create({ href })]),
              )
              .removeStoredMark(this.type)
          },
        }),
      ]
    },
    // How a link looks and opens is not for the text of someone else to say.
    addAttributes() {
      const all = Object.entries((this.parent?.() ?? {}) as Record<string, object>)
      const isOurs = (name: string) => name !== 'href' && name !== 'title'
      return Object.fromEntries(
        all.map(([name, one]) => [name, isOurs(name) ? { ...one, parseHTML: () => null } : one]),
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
    shouldAutoLink: (url) => /^https?:/.test(url),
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
const CHECK = /^\[[ xX]\](?: |$)/
html.core.ruler.after('inline', 'checklists', ({ tokens }) => {
  type Token = (typeof tokens)[number]
  const lists: { list: Token; items: { item: Token; text: Token | undefined }[] }[] = []
  tokens.forEach((token, index) => {
    if (token.type.endsWith('_list_open')) lists.push({ list: token, items: [] })
    // After an item comes its paragraph, and then its text.
    if (token.type === 'list_item_open')
      lists.at(-1)?.items.push({ item: token, text: tokens[index + 2] })
    if (!token.type.endsWith('_list_close')) return
    const { list, items = [] } = lists.pop() ?? {}
    const isCheck = ({ text }: { text: Token | undefined }) =>
      text?.type === 'inline' && CHECK.test(text.content)
    if (!items.some(isCheck)) return
    // GitHub also has checks in a list with numbers, or next to other items. The editor does not.
    if (token.type !== 'bullet_list_close' || !items.every(isCheck)) {
      list?.attrSet('data-mixed', '')
      return
    }
    list?.attrSet('data-type', 'taskList')
    for (const { item, text } of items) {
      item.attrSet('data-type', 'taskItem')
      item.attrSet('data-checked', String(text?.content.startsWith('[ ]') !== true))
      const first = text?.children?.[0]
      if (first) first.content = first.content.replace(CHECK, '')
    }
  })
})
/** With these, a page hides the text that follows, such as in "Set the <title> of the page". */
const HIDING =
  /<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext|template|noscript|object)[\s/>])/gi
html.renderer.rules.html_inline = (tokens, index) =>
  (tokens[index]?.content ?? '')
    .replaceAll(
      /<!--[\s\S]*?-->/g,
      (note) => `<span ${NOTE}="${html.utils.escapeHtml(note)}"></span>`,
    )
    .replaceAll(HIDING, '&lt;')
html.renderer.rules.html_block = html.renderer.rules.html_inline

const pageOf = (text: string): string =>
  // The last line of code ends here, and does not start another one.
  html.render(text).replaceAll('\n</code></pre>', '</code></pre>')

export const documentOf = (text: string): Doc =>
  Reader.fromSchema(schema).parse(new DOMParser().parseFromString(pageOf(text), 'text/html').body)
export const fromMarkdown = (text: string): JSONContent => documentOf(text).toJSON() as JSONContent

/** A link that shows its own address. After a letter, it is only a link with its brackets. */
const isBare = (link: Mark, parent: Doc, index: number): boolean => {
  const { text } = parent.child(index)
  const before = index === 0 ? '' : (parent.child(index - 1).text ?? '')
  const isAlone = index + 1 === parent.childCount || !link.isInSet(parent.child(index + 1).marks)
  return text === link.attrs.href && /^https?:/.test(text ?? '') && !/\w$/.test(before) && isAlone
}
let isBareNow = false
let isInTable = false

type Writer = ConstructorParameters<typeof MarkdownSerializer>[0][string]
/** Right after another list, the other sign starts a new one. Markdown has no empty lines to part them. */
const signOf = (parent: Doc, index: number): string => {
  const isEmpty = ({ type, content }: Doc) => type.name === 'paragraph' && content.size === 0
  const last = parent.children.findLastIndex((one, at) => at < index && !isEmpty(one))
  const isAfterList = last >= 0 && /^(bullet|task)List$/.test(parent.child(last).type.name)
  return isAfterList && signOf(parent, last) === '-' ? '*' : '-'
}
/** So that a text reads as it was typed. The library leaves "__tests__" and "1) a" as they are. */
const escapeIn = (state: Parameters<Writer>[0], text: string, isStart: boolean): string => {
  const escaped = state
    .esc(text, isStart)
    .replaceAll(/(?:\\?_){2,}/g, (run) => run.replaceAll('\\', '').replaceAll('_', '\\_'))
  return isStart ? escaped.replace(/^(\s*\d+)\)/, '$1\\)') : escaped
}
/** A sign with nothing after it would turn the line above it into a heading. */
const leaveLine: (...args: Parameters<Writer>) => void = (state, node) => {
  if (node.firstChild?.textContent === '' && node.firstChild.childCount === 1) state.write('')
}
const items: Writer = (state, node) => {
  state.renderContent(node)
}
/** One more than inside the code, with a space when there are any. */
const ticksAround = ({ text = '' }: Doc): [open: string, close: string] => {
  const lengths = (text.match(/`+/g) ?? []).map(({ length }) => length)
  const ticks = '`'.repeat(Math.max(0, ...lengths) + 1)
  return lengths.length === 0 ? [ticks, ticks] : [`${ticks} `, ` ${ticks}`]
}
export type ImageFields = { src: string } & Record<
  'alt' | 'title' | 'width' | 'height',
  string | null
>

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
      const lengths = (node.textContent.match(/`{3,}/g) ?? []).map(({ length }) => length + 1)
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
    image: (state, { attrs }) => {
      const { src, alt, title, width, height } = attrs as ImageFields
      if (width === null && height === null) {
        const words = title === null ? '' : ` "${title.replaceAll('"', '\\"')}"`
        const address = src.replaceAll(/[()]/g, '\\$&')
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
      const widthOf = (row: Doc) =>
        row.children.reduce((sum, { attrs }) => sum + Number(attrs.colspan), 0)
      // Markdown has no merged cells. Without its empty ones, a row would lose what is below them.
      const width = Math.max(...node.children.map(widthOf))
      node.forEach((row, _, index) => {
        const signs: string[] = []
        row.forEach((cell) => {
          const { align } = cell.attrs as { align?: string | null }
          const left = align === 'left' || align === 'center' ? ':' : '-'
          signs.push(`${left}-${align === 'right' || align === 'center' ? ':' : '-'}`)
          state.write('| ')
          let isFirst = true
          // A cell of a website can have lists, which leave their lines here.
          cell.descendants((part) => {
            if (!part.isTextblock) return true
            if (!isFirst) state.write('<br>')
            isFirst = false
            state.renderInline(part, false)
            return false
          })
          state.write(` ${'|  '.repeat(Number(cell.attrs.colspan) - 1)}`)
        })
        state.write(`${'|  '.repeat(width - widthOf(row))}|`)
        while (signs.length < width) signs.push('---')
        state.ensureNewLine()
        if (index > 0) return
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
      text.split(/(https?:\/\/[^\s<>]+)/).forEach((part, at) => {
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
        isBareNow ? '' : `](${String(attrs.href).replaceAll(/[()"]/g, '\\$&')})`,
      mixable: true,
    },
  },
  {
    hardBreakNodeName: 'hardBreak',
    // What would turn into a tag, or into another sign.
    escapeExtraCharacters: /<(?=[a-z/!?])|&(?=#?\w+;)/gi,
  },
)

export const toMarkdown = (content: JSONContent): string =>
  writer.serialize(Doc.fromJSON(schema, content), { tightLists: true }).trim()

/** The space around a tag, and the paragraphs in a list, make no difference on screen. */
const looksOf = (text: string): string =>
  pageOf(text)
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part, index) =>
      // In code, every space counts.
      index % 2 === 1
        ? part
        : part
            .replaceAll(/<img ([^>]*?)\/?>/g, (_, fields: string) => {
              const each = (fields.match(/[\w-]+="[^"]*"/g) ?? []).filter((one) => one !== 'alt=""')
              return `<img ${each.toSorted().join(' ')}>`
            })
            // Bold around a link, or in it.
            .replaceAll(/<(strong|em|s)>(<a [^>]*>)([^<]*)<\/a><\/\1>/g, '$2<$1>$3</$1></a>')
            .replaceAll(/<\/?p>/g, ' ')
            .replaceAll(/\s+/g, ' ')
            .replaceAll(/ ?(<[^>]*>) ?/g, '$1')
            .trim(),
    )
    .join('')
/**
 * Formulas, footnotes, quotes such as "[!NOTE]", addresses on a line of their own, and an address right before
 * the end of what is formatted. They would turn into something else without a sign.
 */
const ONLY_GITHUB = /^\s*\$\$|\[\^|^\s*>\s*\[!|^\s*\[[^\]]+\]:|https?:\/\/\S+(?:~~|_)(?!\S)/m

/**
 * Whether the spaces at the start of its lines mean more than Markdown knows, as in code, settings, or
 * the lines of an error.
 */
export const isCode = (text: string): boolean => {
  // The items of a list can have any spaces before them.
  const indented = (one: string) => one.match(/^[ \t]+(?![ \t]|[-*+] |\d+[.)] )/gm)?.length ?? 0
  return indented(text) > indented(toMarkdown(fromMarkdown(text)))
}

export const hasImages = (text: string): boolean => /!\[|<img/.test(text)

/** Whether a text comes out of the editor as it went in. If not, someone changes it as Markdown. */
export const canEdit = (text: string): boolean => {
  if (ONLY_GITHUB.test(text)) return false
  const after = toMarkdown(fromMarkdown(text))
  return looksOf(after) === looksOf(text) && toMarkdown(fromMarkdown(after)) === after
}

const checksOf = (text: string): string[] => pageOf(text).match(/data-checked="\w+"/g) ?? []

/**
 * Checks one item of a checklist, or unchecks it. They count from 0, in the order of the text. It
 * changes nothing else, so it also works for a text that the editor would change.
 */
export const withChecked = (text: string, index: number, isChecked: boolean): string => {
  const wanted = checksOf(text).with(index, `data-checked="${isChecked}"`).join()
  const sign = isChecked ? '[x]' : '[ ]'
  const changed = [...text.matchAll(/\[[ xX]\]/g)].map(
    (found) => text.slice(0, found.index) + sign + text.slice(found.index + 3),
  )
  // The same sign can be in code, or in the middle of a line.
  return changed.find((one) => checksOf(one).join() === wanted) ?? text
}
