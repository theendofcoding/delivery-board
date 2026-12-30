// @vitest-environment happy-dom
import type { Transaction } from '@tiptap/pm/state'
import { Editor, type JSONContent } from '@tiptap/react'
import { expect, it } from 'vitest'
import {
  canEdit,
  documentOf,
  formatting,
  fromMarkdown,
  isCode,
  toMarkdown,
  withChecked,
} from './formatting.ts'

const through = (text: string): string => toMarkdown(fromMarkdown(text))

it.each([
  'One\nline after the other\n\nAnd a paragraph',
  '**Bold**, *italic*, ~~gone~~, and `code_with_signs`',
  '## A title\n\n- one\n- two\n  - three',
  '3. third\n4. fourth',
  '- [ ] to do\n- [x] done',
  '> A quote',
  'The [`code`](https://example.com) and **the `other`**',
  '```ts\nconst a = b < c && "d"\n```',
  'Look ![at this](https://github.com/user-attachments/assets/1-a) here',
  'See https://example.com/a_b?c=1&d=2 and [this](https://example.com)',
  'For @ana, see #12, shop#4, and from C++ to C++',
])('keeps %j as it is', (text) => {
  expect(through(text)).toBe(text)
  expect(canEdit(text)).toBe(true)
})

it.each([
  '* a list\n* with stars',
  '- far\n\n- apart',
  '_italic_ and __bold__',
  'snake_case, 2 * 3 * 4, and C:\\new',
  '| a | b |\n| --- | :-: |\n| 1 | **2** |',
  'A windows\r\nline',
  '<https://example.com>',
  'Read **[the docs](https://example.com)**',
])('writes %j another way that looks the same', (text) => {
  expect(canEdit(text)).toBe(true)
  // And only once.
  expect(through(through(text))).toBe(through(text))
})

it.each([
  '<details><summary>More</summary>\n\nText\n\n</details>',
  'Press <kbd>Cmd</kbd>',
  'Text[^1]\n\n[^1]: A note',
  '~~fix https://example.com/a~~ done',
  '$$\\frac{a}{b}$$',
  'Text\n\n[//]: # (a hidden note)',
  '1. [ ] a check with a number',
  '- [ ] a check\n- and none',
  '> [!NOTE]\n> Careful',
])('does not let the editor change %j', (text) => {
  expect(canEdit(text)).toBe(false)
})

it('keeps the notes of a template, and the size of an image, as GitHub writes them', () => {
  const text =
    '<!-- Describe the problem -->\n\nIt is slow\n\n<img width="300" height="20" alt="a" src="https://example.com/a.png" />'
  expect(through(text)).toBe(text)
  expect(canEdit(text)).toBe(true)
  expect(canEdit('```html\n<!-- b -->\n```')).toBe(true)
})

it.each([
  '- a\n\n    ```sh\n    npm i\n      --deep\n    ```',
  '1. Run\n   ```yaml\n   a:\n     b: 1\n   ```\n2. Look',
  '1. a\n   - b\n     ```sh\n     npm i\n     ```',
  '- [ ] a\n    ```sh\n    npm i\n    ```',
])('keeps the code inside the list of %j', (text) => {
  expect(canEdit(text)).toBe(true)
  const code = /(npm i|a:)(\n\s+[-\w].*)?/u
  const find = (node: JSONContent): string[] =>
    node.type === 'codeBlock'
      ? [node.content?.[0]?.text ?? '']
      : (node.content ?? []).flatMap((child) => find(child))
  expect(find(fromMarkdown(text))).toHaveLength(1)
  expect(find(fromMarkdown(through(text)))).toStrictEqual(find(fromMarkdown(text)))
  expect(find(fromMarkdown(text))[0]).toMatch(code)
})

const typed = (...content: JSONContent[]): string =>
  toMarkdown({ type: 'doc', content: [{ type: 'paragraph', content }] })

it('writes what someone types so that it reads the same', () => {
  expect(typed({ type: 'text', text: 'see https://e.com/my_app_x?a=1&b=2' })).toBe(
    'see https://e.com/my_app_x?a=1&b=2',
  )
  expect(typed({ type: 'text', text: 'a <b> tag, &copy; and 1 < 2 & 3' })).toBe(
    'a \\<b> tag, \\&copy; and 1 < 2 & 3',
  )
  expect(
    typed({ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: '- b' }),
  ).toBe('a\n\\- b')
  for (const text of [
    'src/__tests__/a.ts',
    '__init__.py',
    'a.__proto__',
    '1) go',
    'my_app_x',
    '_a_ __b__',
  ]) {
    expect(fromMarkdown(typed({ type: 'text', text })).content).toStrictEqual([
      { type: 'paragraph', content: [{ type: 'text', text }] },
    ])
  }
  const bold = { type: 'text', text: 'bold ', marks: [{ type: 'bold' }] }
  expect(typed(bold, { type: 'text', text: 'and not' })).toBe('**bold** and not')
})

it.each([
  '- [ ] a\n- [ ]',
  '- [ ]',
  '- [x] a\n- [ ] \n- [ ] b',
  '- a\n\n  -',
  '1. a\n\n   1.',
  '1.\n2.',
])('keeps the empty items of %j', (text) => {
  expect(canEdit(text)).toBe(true)
  expect(through(text).replaceAll(/[ \n]+/gu, ' ')).toBe(text.replaceAll(/[ \n]+/gu, ' '))
})

it('keeps every cell of a table with merged cells, or lists in them', () => {
  const text = (words: string): JSONContent => ({
    type: 'paragraph',
    content: [{ type: 'text', text: words }],
  })
  const cell = (words: string, attributes = {}): JSONContent => ({
    type: 'tableCell',
    attrs: attributes,
    content: [text(words)],
  })
  const list = ['x', 'y'].map((one) => ({ type: 'listItem', content: [text(one)] }))
  const rows = [
    [cell('Title', { colspan: 2 })],
    [cell('a'), cell('b')],
    [{ type: 'tableCell', content: [{ type: 'bulletList', content: list }] }],
  ]
  const content = rows.map((cells) => ({ type: 'tableRow', content: cells }))
  expect(toMarkdown({ type: 'doc', content: [{ type: 'table', content }] })).toBe(
    '| Title |  |\n| --- | --- |\n| a | b |\n| x<br>y |  |',
  )
})

it.each([
  ['services:\n  web:\n    image: a', true],
  ['Error: no\n    at Object.<anonymous> (/a.js:1)', true],
  ['- a\n    - b\n\nText\nand more', false],
  ['### Bug\n - OS: mac\n - Browser: chrome', false],
  ['1. a\n  - b\n  - c\n2. d', false],
  ['1. a\n   ```\n   b\n   ```', false],
])('knows whether the spaces of %j are those of code', (text, expected) => {
  expect(isCode(text)).toBe(expected)
})

it('keeps two lists apart', () => {
  const list = (type: string, item: string): JSONContent => ({
    type,
    content: [
      { type: item, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] },
    ],
  })
  const text = toMarkdown({
    type: 'doc',
    content: [list('bulletList', 'listItem'), { type: 'paragraph' }, list('taskList', 'taskItem')],
  })
  expect(fromMarkdown(text).content?.map(({ type }) => type)).toStrictEqual([
    'bulletList',
    'taskList',
  ])
})

it('checks an item, and changes nothing else', () => {
  const text = '<details>\n\n* [ ] a `[ ]`\n   * [x] b\n\n```\n- [ ] c\n```\n\n- [ ] d\n</details>'
  expect(withChecked(text, 0, true)).toBe(text.replace('[ ] a', '[x] a'))
  expect(withChecked(text, 1, false)).toBe(text.replace('[x] b', '[ ] b'))
  expect(withChecked(text, 2, true)).toBe(text.replace('[ ] d', '[x] d'))
})

it('keeps an image in a paragraph, also inside a list', () => {
  const text =
    'One\n\n![a](https://example.com/a.png)\n\n- two\n\n  ![b](https://example.com/b.png)'
  expect(canEdit(text)).toBe(true)
  const isBare = ({ type, content = [] }: JSONContent): boolean =>
    content.some((child) => (child.type === 'image' && type !== 'paragraph') || isBare(child))
  expect(isBare(fromMarkdown(text))).toBe(false)
})

// The editor reads such a text as a number.
it.each(['![2024](https://example.com/a.png)', '![a](https://example.com/a.png "2024")'])(
  'keeps the number in %j',
  (text) => {
    expect(through(text)).toBe(text)
    expect(canEdit(text)).toBe(true)
  },
)

/** What an editor writes after someone types this, letter by letter. A new line is Enter. */
const afterTyping = (text: string): string => {
  const editor = new Editor({ extensions: formatting((address) => address) })
  const { view } = editor
  for (const letter of text) {
    const { from, to } = view.state.selection
    if (letter === '\n') {
      const event = new KeyboardEvent('keydown', { key: 'Enter' })
      view.someProp('handleKeyDown', (handle) => handle(view, event))
      continue
    }
    const insert = (): Transaction => view.state.tr.insertText(letter, from, to)
    const isDone = view.someProp('handleTextInput', (type) => type(view, from, to, letter, insert))
    if (isDone !== true) {
      view.dispatch(insert())
    }
  }
  const markdown = toMarkdown(editor.getJSON())
  editor.destroy()
  return markdown
}

it.each([
  ['- [ ] one\ntwo', '- [ ] one\n- [ ] two'],
  ['[x] one', '- [x] one'],
  ['- one\n[ ] two', '- one\n\n* [ ] two'],
  ['- one\n- two', '- one\n- \\- two'],
  ['See README.md and https://example.com now', 'See README.md and https://example.com now'],
  ['See [docs](https://example.com) now', 'See [docs](https://example.com) now'],
])('formats %j while someone types it', (typedText, expected) => {
  expect(afterTyping(typedText)).toBe(expected)
})

it.each(['title', 'textarea', 'script', 'template', 'object'])(
  'shows the text after the name of the tag %s',
  (tag) => {
    const text = `- [ ] Set the <${tag}> of the page\n- [ ] Then this\n\nAnd <${tag}>that</${tag}>.`
    const page = documentOf(text)
    expect(page.textContent).toContain(`Set the <${tag}> of the page`)
    expect(page.textContent).toContain('Then this')
    expect(page.lastChild?.textContent).toBe(`And <${tag}>that</${tag}>.`)
    // The editor keeps the names too.
    const after = documentOf(toMarkdown(fromMarkdown(text)))
    expect(after.textContent).toBe(page.textContent)
  },
)
