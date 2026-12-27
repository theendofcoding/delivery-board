// @vitest-environment happy-dom
/** Writes and reads the texts of an issue. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Issue } from '../core/model.ts'
import { issueHref } from './route.ts'
import { open, services, setUp, slowAnswer, write } from './testing.tsx'

setUp()

const issueCalled = async (title: string): Promise<Issue> => {
  const found = (await services.tracker.load()).issues.find((one) => one.title === title)
  if (!found) throw new Error(`No issue called ${title}`)
  return found
}
/** Opens the issue on its own page, with this description. */
const openWith = async (description: string) => {
  const { id, title } = await issueCalled('Suggest a spelling')
  await services.tracker.updateIssue(id, { description })
  const user = await open(issueHref(id), title)
  const saved = async () => (await issueCalled(title)).description
  return { user, saved, id }
}
const imageFile = () => new File(['image'], 'New screen.png', { type: 'image/png' })

it('shows a description with its formatting, and links that open in another tab', async () => {
  await openWith(
    '## Why\n\nSee [the design](https://example.com/design) and `code`.\n\n- one\n- two',
  )
  screen.getByRole('heading', { name: 'Why' })
  screen.getByText('code', { selector: 'code' })
  expect(screen.getByText('one').closest('ul')).not.toBeNull()
  const link = screen.getByRole('link', { name: 'the design' })
  expect(link.getAttribute('href')).toBe('https://example.com/design')
  expect(link.getAttribute('target')).toBe('_blank')
})

it('never runs what is in a text', async () => {
  await openWith(
    '<img src=x onerror="alert(1)"><script>alert(1)</script>\n\n[a](javascript:alert(1))',
  )
  const text = document.querySelector('.formatted')
  expect(text?.innerHTML).not.toMatch(/onerror=|<script|href=/)
})

it('checks an item of a checklist without opening the editor', async () => {
  const { user, saved } = await openWith('- [ ] one\n  - [ ] inside\n- [x] two')
  await user.click(screen.getByRole('checkbox', { name: 'inside' }))
  await waitFor(async () => {
    expect(await saved()).toBe('- [ ] one\n  - [x] inside\n- [x] two')
  })
  await user.click(screen.getByRole('checkbox', { name: 'two' }))
  await waitFor(async () => {
    expect(await saved()).toBe('- [ ] one\n  - [x] inside\n- [ ] two')
  })
})

it('edits a text that the visual editor would change as Markdown', async () => {
  const text = 'One<!-- a note -->\n\n<details><summary>More</summary>Two</details>'
  const { user, saved } = await openWith(text)
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  const field = screen.getByLabelText<HTMLTextAreaElement>('Description')
  expect(field.value).toBe(text)
  await user.type(field, '!')
  await user.keyboard('{Control>}{Enter}{/Control}')
  await waitFor(async () => {
    expect(await saved()).toBe(`${text}!`)
  })
})

it('formats with the toolbar, which takes one stop of the Tab key', async () => {
  const { user, saved } = await openWith('word')
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  const tools = within(screen.getAllByRole('toolbar', { name: 'Formatting' })[0] ?? document.body)
  const bold = tools.getByRole('button', { name: 'Bold' })
  bold.focus()
  await user.keyboard('{ArrowLeft}')
  expect(document.activeElement).toBe(tools.getByRole('button', { name: 'Image' }))
  await user.keyboard('{ArrowRight}')
  expect(document.activeElement).toBe(bold)
  await user.click(tools.getByRole('button', { name: 'Checklist' }))
  await user.click(tools.getByRole('button', { name: 'Link' }))
  await user.type(screen.getByLabelText('Web address of the link'), 'example.com{Enter}')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(async () => {
    expect(await saved()).toBe('- [ ] word[https://example.com](https://example.com)')
  })
})

it('keeps the description as it was on Cancel', async () => {
  const { user, saved } = await openWith('Before')
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  await write('Description', ' and after')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  screen.getByText('Before', { selector: 'p' })
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  expect(screen.getByLabelText('Description').textContent).toBe('Before')
  expect(await saved()).toBe('Before')
})

it('sends the images that someone pastes, with their addresses in the text', async () => {
  const { user } = await openWith('')
  const add = vi.spyOn(services.tracker, 'addComment')
  await write('Add a comment', 'Look:')
  const file = imageFile()
  fireEvent.paste(screen.getByLabelText('Add a comment'), {
    clipboardData: { files: [file], getData: () => '' },
  })
  await screen.findByRole('img', { name: 'New screen' })
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await waitFor(() => {
    expect(add).toHaveBeenCalledOnce()
  })
  const [, text, images = []] = add.mock.calls[0] ?? []
  expect(images).toEqual([{ address: expect.stringMatching(/^blob:/) as string, file }])
  expect(text).toBe(`Look:\n\n![New screen](${images[0]?.address ?? ''})`)
})

it('sends a comment once, also with two clicks', async () => {
  const { user } = await openWith('')
  const { answer, finish } = slowAnswer()
  const add = vi.spyOn(services.tracker, 'addComment').mockReturnValue(answer)
  await write('Add a comment', 'Hello')
  const button = screen.getByRole('button', { name: 'Comment' })
  await user.dblClick(button)
  expect(button).toHaveProperty('disabled', true)
  finish()
  await waitFor(() => {
    expect(screen.getByLabelText('Add a comment').textContent).toBe('')
  })
  expect(add).toHaveBeenCalledOnce()
})

it('says on which day and at what time an issue was added', async () => {
  const { id, title } = await issueCalled('Remove personal data from exports')
  await open(issueHref(id), title)
  expect(screen.getByText(/^Added/).textContent).toMatch(/^Added \w+ \d+, 9:30\sAM$/)
})

it('changes only the comments of the person who uses it', async () => {
  const { id, title } = await issueCalled('Remove personal data from exports')
  const user = await open(issueHref(id), title)
  // Two people wrote one, and only one of them is here.
  await screen.findByRole('button', { name: 'Edit your comment' })
  expect(
    (await screen.findAllByRole('listitem')).filter((one) => one.closest('.comments > li') === one),
  ).toHaveLength(2)
  await user.click(screen.getByRole('button', { name: 'Edit your comment' }))
  await write('Your comment', 'Yes!')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText('Yes!', { selector: 'p' })
  expect((await services.tracker.loadDetails(id, 100)).comments).toHaveLength(2)
})

it('adds an issue with a description, and keeps the text when only that fails', async () => {
  const user = await open('#board-core', 'Core team board')
  const add = async (title: string) => {
    await user.click(screen.getByRole('button', { name: 'Add issue' }))
    const form = within(screen.getByRole('dialog'))
    await user.type(form.getByLabelText('Title'), title)
    await user.selectOptions(form.getByLabelText('Started project'), 'Security audit export')
    await write('Description', 'With **details**')
    await user.click(form.getByRole('button', { name: 'Add issue' }))
  }
  await add('First')
  await screen.findByText(/^Added “First”\./)
  expect((await issueCalled('First')).description).toBe('With **details**')

  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(services.tracker, 'updateIssue').mockRejectedValueOnce(new Error('Offline'))
  await add('Second')
  await screen.findByText(/^Added “Second”\. Its description could not be saved\./)
  await user.click(screen.getByRole('link', { name: 'Open issue' }))
  expect((await screen.findByLabelText('Description')).textContent).toBe('With details')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(async () => {
    expect((await issueCalled('Second')).description).toBe('With **details**')
  })
})

it('keeps every check of a checklist, also with a slow tracker', async () => {
  const { user, saved } = await openWith('- [ ] one\n- [ ] two\n- [ ] three')
  const { updateIssue } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'updateIssue').mockImplementation(async (...args) => {
    await answer
    await updateIssue(...args)
  })
  for (const name of ['one', 'two', 'three']) {
    const box = () => screen.getByRole('checkbox', { name })
    await user.click(box())
    expect(box()).toHaveProperty('checked', true)
    expect(document.activeElement).toBe(box())
  }
  finish()
  await waitFor(async () => {
    expect(await saved()).toBe('- [x] one\n- [x] two\n- [x] three')
  })
})

it('leaves the last change alone when someone undoes their typing', async () => {
  const { user, id } = await openWith('Text')
  await user.selectOptions(screen.getByLabelText('Status'), 'Blocked')
  await screen.findByText('Moved “Suggest a spelling” to Blocked.')
  await write('Add a comment', 'Hello')
  screen.getByLabelText('Add a comment').focus()
  await user.keyboard('{Control>}z{/Control}')
  expect(screen.queryByText('Undone.')).toBeNull()
  const { issues } = await services.tracker.load()
  expect(issues.find((one) => one.id === id)?.statusChanges.at(-1)?.to).toBe('blocked')
})

it('does not send an image again to undo it', async () => {
  const { user, saved } = await openWith('Before')
  const update = vi.spyOn(services.tracker, 'updateIssue')
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  fireEvent.paste(screen.getByLabelText('Description'), {
    clipboardData: { files: [imageFile()], getData: () => '' },
  })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(async () => {
    expect(await saved()).toBe('Before')
  })
  expect(update.mock.calls.map(([, , images = []]) => images.length)).toEqual([1, 0])
})

it('says that the change to a comment is not saved yet', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await user.click(await screen.findByRole('button', { name: 'Edit your comment' }))
  await write('Your comment', 'More')
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await screen.findByText(
    'The change to your comment on “Remove personal data from exports” is not saved yet.',
  )
})

it('goes back to the button that someone used to edit a comment', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await user.click(await screen.findByRole('button', { name: 'Edit your comment' }))
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit your comment' }))
})

it('takes back a title with Escape, and never the title that someone else gave it', async () => {
  const { user, id } = await openWith('')
  const title = screen.getByLabelText<HTMLTextAreaElement>('Title')
  await user.type(title, ' oops{Escape}')
  expect(title.value).toBe('Suggest a spelling')

  // The field has the focus, and nobody typed.
  await services.tracker.updateIssue(id, { title: 'Suggest a word' })
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => {
    expect(title.value).toBe('Suggest a word')
  })
  await user.tab()
  expect((await issueCalled('Suggest a word')).id).toBe(id)
})

it('keeps a new issue that was not added for the next time', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  await user.type(screen.getByLabelText('Title'), 'Later')
  await write('Description', 'Not **yet**')
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await screen.findByText(/Your new issue is not added yet/)
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  expect(screen.getByLabelText('Title')).toHaveProperty('value', 'Later')
  await user.selectOptions(screen.getByLabelText('Started project'), 'Security audit export')
  screen.getByLabelText('Description').focus()
  await user.keyboard('{Control>}{Enter}{/Control}')
  await screen.findByText(/^Added “Later”\./)
  expect((await issueCalled('Later')).description).toBe('Not **yet**')
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  expect(screen.getByLabelText('Title')).toHaveProperty('value', '')
})

it('turns a pasted link into one', async () => {
  const { user } = await openWith('')
  const add = vi.spyOn(services.tracker, 'addComment')
  const paste = (text: string) =>
    fireEvent.paste(screen.getByLabelText('Add a comment'), {
      clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? text : '') },
    })
  paste('[docs](https://example.com)')
  const link = await screen.findByRole('link', { name: 'docs' })
  expect(link.getAttribute('href')).toBe('https://example.com')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await waitFor(() => {
    expect(add.mock.calls[0]?.[1]).toBe('[docs](https://example.com)')
  })
})

const pasteIn = (label: string, texts: Record<string, string>) =>
  fireEvent.paste(screen.getByLabelText(label), {
    clipboardData: { files: [], getData: (type: string) => texts[type] ?? '' },
  })

it.each([
  [
    'an error with its lines',
    { 'text/plain': 'Error\n    at Object.<anonymous> (/app.js:3)' },
    /^```\nError\n {4}at Object\.<anonymous> \(\/app\.js:3\)\n```$/,
  ],
  ['numbers', { 'text/plain': '1. a\n2. b' }, /^1\. a\n2\. b$/],
  ['code', { 'text/plain': '```js\na\n```' }, /^```js\na\n```$/],
  [
    'an error',
    { 'text/plain': 'at Object.<anonymous> (/app.js:3)\nat run' },
    /Object\.\\<anonymous>/,
  ],
  [
    'Markdown from VS Code',
    {
      'text/plain': '## Title\n\n- [ ] a',
      'text/html': '<div>## Title</div><div>- [ ] a</div>',
      'vscode-editor-data': '{"version":1,"mode":"markdown"}',
    },
    /^## Title\n\n- \[ \] a$/,
  ],
])('keeps all of %s that someone pastes', async (_, texts, expected) => {
  const { user, saved } = await openWith('')
  await user.click(screen.getByRole('button', { name: 'Add a description' }))
  pasteIn('Description', texts)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(async () => {
    expect(await saved()).toMatch(expected)
  })
})

it('goes to the full page and back, and closes both to the board', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Leave full page' }))
  await screen.findByRole('dialog')
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await screen.findByRole('heading', { name: 'Core team board' })
  await waitFor(() => {
    expect(document.activeElement?.textContent).toContain('Remove personal data from exports')
  })
})

it('has no way back from an issue that was opened with its link', async () => {
  const { id } = await openWith('')
  expect(id).not.toBe('')
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
})

it('brings back what someone canceled', async () => {
  const { user } = await openWith('Before')
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  await write('Description', 'A long text')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByLabelText('Description')).toBeNull()
  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => {
    expect(screen.getByLabelText('Description').textContent).toBe('BeforeA long text')
  })
})

it('keeps a new issue that could not be added after someone closed it', async () => {
  const user = await open('#board-core', 'Core team board')
  const { answer, finish } = slowAnswer()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(services.tracker, 'createIssue').mockImplementation(async () => {
    await answer
    throw new Error('Offline')
  })
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  await user.type(screen.getByLabelText('Title'), 'Mine')
  await user.selectOptions(screen.getByLabelText('Started project'), 'Security audit export')
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add issue' }))
  await user.click(screen.getByRole('button', { name: 'Close' }))
  finish()
  await screen.findByText(/could not be saved/)
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  expect(screen.getByLabelText('Title')).toHaveProperty('value', 'Mine')
})

it('keeps the tools of an editor that someone used, so that the next click lands', async () => {
  const { user } = await openWith('Text')
  const editor = () => screen.getByLabelText('Add a comment').closest('.editor')
  expect(editor()?.hasAttribute('data-open')).toBe(false)
  screen.getByLabelText('Add a comment').focus()
  await user.click(screen.getByLabelText('Title'))
  expect(editor()?.hasAttribute('data-open')).toBe(true)
})

it('stays on its page when someone comes back to a link that they followed', async () => {
  const { user } = await openWith('')
  await user.click(screen.getByRole('link', { name: 'Search that forgives typos' }))
  await screen.findByRole('heading', { name: 'Search that forgives typos' })
  window.history.back()
  await screen.findByLabelText('Add a comment')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('does not take what someone else changed for a change of the person', async () => {
  const { user, id } = await openWith('Before')
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  await services.tracker.updateIssue(id, { description: 'From someone else' })
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(async () => {
    const { issues } = await services.tracker.load()
    expect(issues.find((one) => one.id === id)?.description).toBe('From someone else')
  })
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await screen.findByText('From someone else')
  expect(screen.queryByText(/^Discarded/)).toBeNull()
})

it('shows a comment on the full page that was sent before', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  const { addComment } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'addComment').mockImplementation(async (...args) => {
    await answer
    await addComment(...args)
  })
  await write('Add a comment', 'On its way')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  finish()
  await screen.findByText('On its way')
})

it('adds a new issue once, however often someone asks for it', async () => {
  const user = await open('#board-core', 'Core team board')
  const create = vi.spyOn(services.tracker, 'createIssue')
  await user.click(screen.getByRole('button', { name: 'Add issue' }))
  await user.type(screen.getByLabelText('Title'), 'Once')
  await user.selectOptions(screen.getByLabelText('Started project'), 'Security audit export')
  const form = screen.getByLabelText('Title').closest('form')
  if (!form) throw new Error('No form')
  fireEvent.submit(form)
  fireEvent.submit(form)
  await screen.findByText(/^Added “Once”\./)
  expect(create).toHaveBeenCalledTimes(1)
})

it('says why an image does not go into a comment that is there already', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await user.click(await screen.findByRole('button', { name: 'Edit your comment' }))
  fireEvent.paste(screen.getByLabelText('Your comment'), {
    clipboardData: { files: [imageFile()], getData: () => '' },
  })
  await screen.findByText('To add an image, write a new comment.')
})

it('goes on from the Edit button after a save that took a while', async () => {
  const { user } = await openWith('Text')
  const { updateIssue } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'updateIssue').mockImplementation(async (...args) => {
    await answer
    await updateIssue(...args)
  })
  await user.click(screen.getByRole('button', { name: 'Edit the description' }))
  await write('Description', ' and more')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true)
  finish()
  await waitFor(() => {
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit the description' }),
    )
  })
})

it('leaves a checklist in place when the comments arrive', async () => {
  const { answer, finish } = slowAnswer()
  const { loadDetails } = services.tracker
  vi.spyOn(services.tracker, 'loadDetails').mockImplementation(async (id, count) => {
    await answer
    return loadDetails(id, count)
  })
  await openWith('- [ ] one')
  const box = screen.getByRole('checkbox', { name: 'one' })
  finish()
  await waitFor(() => {
    expect(screen.queryByText('Loading the comments…')).toBeNull()
  })
  expect(screen.getByRole('checkbox', { name: 'one' })).toBe(box)
})

it('takes only the address from a link that someone wrote as a tag', async () => {
  await openWith('<a class="toast" target="_self" href="https://example.com">Here</a>')
  const link = screen.getByRole('link', { name: 'Here' })
  expect(link.className).toBe('')
  expect(link.getAttribute('target')).toBe('_blank')
})

it('leaves the keyboard where someone went while a comment was on its way', async () => {
  const { user } = await openWith('')
  const { addComment } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'addComment').mockImplementation(async (...args) => {
    await answer
    await addComment(...args)
  })
  await write('Add a comment', 'Sent')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  const status = screen.getByLabelText('Status')
  status.focus()
  finish()
  await waitFor(() => {
    expect(screen.getByLabelText('Add a comment').textContent).toBe('')
  })
  expect(document.activeElement).toBe(status)
})

it('leads back to a comment that could not be sent after someone closed the issue', async () => {
  const user = await open('#board-core', 'Core team board')
  const { answer, finish } = slowAnswer()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(services.tracker, 'addComment').mockImplementation(async () => {
    await answer
    throw new Error('Offline')
  })
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await write('Add a comment', 'Not sent')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await user.click(screen.getByRole('button', { name: 'Close' }))
  finish()
  await screen.findByText(/^Your comment on .* is not sent yet\.$/)
  await user.click(screen.getByRole('link', { name: 'Open issue' }))
  await waitFor(() => {
    expect(screen.getByLabelText('Add a comment').textContent).toBe('Not sent')
  })
})

it('stays open when someone cancels the choice of a file', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  const dialog = screen.getByRole('dialog')
  const input = dialog.querySelector('input[type="file"]')
  if (!input) throw new Error('No input')
  // The issue closes with a step back.
  const back = vi.spyOn(window.history, 'back')
  fireEvent(input, new Event('cancel', { bubbles: true }))
  expect(back).not.toHaveBeenCalled()
  fireEvent(dialog, new Event('cancel'))
  expect(back).toHaveBeenCalledOnce()
})

it('leaves a checklist on the page while someone checks it, so that it does not jump', async () => {
  const { user, saved } = await openWith(
    '**Before**\n\n- [ ] one\n- [ ] two\n\n| a |\n| - |\n| b |',
  )
  const [one, two, bold, table] = [
    screen.getByRole('checkbox', { name: 'one' }),
    screen.getByRole('checkbox', { name: 'two' }),
    screen.getByText('Before'),
    screen.getByRole('table'),
  ]
  await user.click(one)
  await waitFor(async () => {
    expect(await saved()).toContain('- [x] one')
  })
  expect(one).toHaveProperty('checked', true)
  for (const element of [one, two, bold, table]) expect(element.isConnected).toBe(true)
})

it('drops the reminder of an issue that someone opens again', async () => {
  const user = await open('#board-core', 'Core team board')
  const openIt = () =>
    user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  await openIt()
  await write('Add a comment', 'Later')
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await screen.findByText(/is not sent yet/)
  await openIt()
  expect(screen.queryByText(/is not sent yet/)).toBeNull()
  expect(screen.getByLabelText('Add a comment').textContent).toBe('Later')
})

it('takes an image that someone drops next to the text, and ignores a file anywhere else', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: 'Remove personal data from exports' }))
  const field = screen.getByLabelText('Add a comment')
  await user.click(field)
  // The editor has images of its own around the cursor.
  const images = () => field.querySelectorAll('img[alt="screen"]')
  const drop = (target: Element) => {
    const files = [new File(['x'], 'screen.png', { type: 'image/png' })]
    // It is false when the browser does nothing with it.
    return fireEvent.drop(target, { dataTransfer: { types: ['Files'], files } })
  }
  expect(drop(screen.getByText('Tom Becker', { selector: '.comments *' }))).toBe(false)
  expect(images()).toHaveLength(0)
  const editor = field.closest('.editor')
  if (!(editor instanceof HTMLElement)) throw new Error('No editor')
  expect(drop(within(editor).getByRole('button', { name: 'Bold' }))).toBe(false)
  await waitFor(() => {
    expect(images()).toHaveLength(1)
  })
})

/** The board, with an issue open that has a checklist in a comment of someone else. */
const openComments = async () => {
  const { id, title } = await issueCalled('Remove personal data from exports')
  const { addComment } = services.tracker
  await addComment(id, 'Mine\n\n- [ ] one\n- [ ] two')
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: title }))
  await screen.findByText('Mine')
  const saved = async () =>
    (await services.tracker.loadDetails(id, 100)).comments.map(({ text }) => text)
  return { user, saved, id }
}
const box = (name: string) => screen.getByRole('checkbox', { name })

it('checks an item in a comment without the editor, also in one of someone else', async () => {
  const { user, saved } = await openComments()
  await user.click(box('the export of last year'))
  expect(box('the export of last year')).toHaveProperty('checked', true)
  // The time is there too.
  screen.getByText(/^Mar 28, 4:42\sPM$/)
  await user.click(box('one'))
  await waitFor(async () => {
    expect(await saved()).toEqual([
      expect.stringContaining('- [x] the export of last year') as string,
      expect.anything() as string,
      'Mine\n\n- [x] one\n- [ ] two',
    ])
  })
})

it('keeps every check in a comment, also on the full page while they are being saved', async () => {
  const { user, saved } = await openComments()
  const { updateComment } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'updateComment').mockImplementation(async (...args) => {
    await answer
    await updateComment(...args)
  })
  await user.click(box('one'))
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  // It looks again, and the tracker still has the old text.
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByText('Mine')
  expect(box('one')).toHaveProperty('checked', true)
  await user.click(box('two'))
  finish()
  await waitFor(async () => {
    expect((await saved()).at(-1)).toBe('Mine\n\n- [x] one\n- [x] two')
  })
  expect(box('one')).toHaveProperty('checked', true)
  expect(box('two')).toHaveProperty('checked', true)
})

it('takes back a check in a comment that could not be saved', async () => {
  const { user } = await openComments()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(services.tracker, 'updateComment').mockRejectedValueOnce(new Error('Offline'))
  await user.click(box('one'))
  await screen.findByText(/could not be saved/)
  await waitFor(() => {
    expect(box('one')).toHaveProperty('checked', false)
  })
})

it('keeps a check that was saved when the next one fails, before the comments load again', async () => {
  const { user, saved } = await openComments()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { updateComment } = services.tracker
  const update = vi.spyOn(services.tracker, 'updateComment')
  await user.click(box('one'))
  await waitFor(async () => {
    expect((await saved()).at(-1)).toContain('- [x] one')
  })
  update.mockRejectedValueOnce(new Error('Offline'))
  await user.click(box('two'))
  await screen.findByText(/could not be saved/)
  expect(box('one')).toHaveProperty('checked', true)
  expect(box('two')).toHaveProperty('checked', false)
  update.mockImplementation(updateComment)
  await user.click(box('two'))
  await waitFor(async () => {
    expect((await saved()).at(-1)).toBe('Mine\n\n- [x] one\n- [x] two')
  })
})

it('keeps a check that failed when a newer one has it too', async () => {
  const { user, saved } = await openComments()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'updateComment').mockImplementationOnce(async () => {
    await answer
    throw new Error('Offline')
  })
  await user.click(box('one'))
  await user.click(box('two'))
  finish()
  await waitFor(async () => {
    expect((await saved()).at(-1)).toBe('Mine\n\n- [x] one\n- [x] two')
  })
  expect(box('one')).toHaveProperty('checked', true)
  expect(box('two')).toHaveProperty('checked', true)
})

it('keeps an edit of a comment that is still being saved when someone checks an item of it', async () => {
  const { user, saved } = await openComments()
  const { updateComment } = services.tracker
  const { answer, finish } = slowAnswer()
  vi.spyOn(services.tracker, 'updateComment').mockImplementation(async (...args) => {
    await answer
    await updateComment(...args)
  })
  await user.click(screen.getAllByRole('button', { name: 'Edit your comment' })[0] as Element)
  await write('Your comment', ' and more')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  await user.click(await screen.findByRole('checkbox', { name: 'one' }))
  finish()
  await waitFor(async () => {
    expect((await saved()).at(-1)).toBe('Mine\n\n- [x] one\n- [ ] two\n\nand more')
  })
})

it('keeps a check on the full page when the dialog before it gets its answer', async () => {
  const { user, saved } = await openComments()
  await user.click(box('one'))
  await waitFor(async () => {
    expect((await saved()).at(-1)).toContain('- [x] one')
  })
  const { loadDetails } = services.tracker
  const [dialog, page] = [slowAnswer(), slowAnswer()]
  vi.spyOn(services.tracker, 'loadDetails')
    .mockImplementationOnce((id, count) => dialog.answer.then(() => loadDetails(id, count)))
    .mockImplementationOnce((id, count) => page.answer.then(() => loadDetails(id, count)))
  fireEvent(document, new Event('visibilitychange'))
  await user.click(screen.getByRole('button', { name: 'Full page' }))
  dialog.finish()
  await user.click(box('two'))
  expect(box('one')).toHaveProperty('checked', true)
  page.finish()
  await waitFor(async () => {
    expect((await saved()).at(-1)).toBe('Mine\n\n- [x] one\n- [x] two')
  })
})

it('shows what someone else changed in a comment after a check', async () => {
  const { user, saved, id } = await openComments()
  await user.click(box('one'))
  await waitFor(async () => {
    expect((await saved()).at(-1)).toContain('- [x] one')
  })
  const { comments } = await services.tracker.loadDetails(id, 100)
  await services.tracker.updateComment(id, comments.at(-1)?.id ?? '', 'Someone changed it')
  await waitFor(() => {
    fireEvent(document, new Event('visibilitychange'))
    screen.getByText('Someone changed it')
  })
})

it('leaves the checks alone in a comment that the tracker does not let someone change', async () => {
  const { loadDetails } = services.tracker
  vi.spyOn(services.tracker, 'loadDetails').mockImplementation(async (id, count) => {
    const { comments, ...others } = await loadDetails(id, count)
    return { comments: comments.map((one) => ({ ...one, canCheck: false })), ...others }
  })
  await openComments()
  expect(box('one')).toHaveProperty('disabled', true)
})

it('loads an image again only when its address is about to expire', async () => {
  const address = 'https://example.com/a.png'
  let count = 0
  const loadDetails = vi.spyOn(services.tracker, 'loadDetails').mockImplementation(() => {
    count += 1
    return Promise.resolve({
      comments: [],
      older: 0,
      imageUrls: { [address]: `${address}?${count}` },
      tagged: [],
    })
  })
  await openWith(`![Screen](${address})`)
  const source = () => screen.getByRole('img', { name: 'Screen' }).getAttribute('src')
  await waitFor(() => {
    expect(source()).toBe(`${address}?1`)
  })
  const lookAgain = async () => {
    const before = loadDetails.mock.calls.length
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(loadDetails).toHaveBeenCalledTimes(before + 1)
  }
  await lookAgain()
  expect(source()).toBe(`${address}?1`)
  const later = performance.now() + 4 * 60_000
  vi.spyOn(performance, 'now').mockReturnValue(later)
  await lookAgain()
  expect(source()).toBe(`${address}?3`)
})

it('changes a link from its end, and keeps its words', async () => {
  const { user } = await openWith('')
  const add = vi.spyOn(services.tracker, 'addComment')
  pasteIn('Add a comment', { 'text/html': 'See <a href="https://a.com/x">the design</a>' })
  await screen.findByRole('link', { name: 'the design' })
  await user.click(screen.getByRole('button', { name: 'Link' }))
  const address = screen.getByLabelText<HTMLInputElement>('Web address of the link')
  expect(address.value).toBe('https://a.com/x')
  await user.clear(address)
  await user.type(address, 'https://b.com/y{Enter}')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await waitFor(() => {
    expect(add.mock.calls[0]?.[1]).toBe('See [the design](https://b.com/y)')
  })
})

it('discards a comment, closes its tools, and brings the text back', async () => {
  const { user } = await openWith('')
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  await user.click(screen.getByLabelText('Add a comment'))
  await write('Add a comment', 'Not sure about this')
  await user.click(await screen.findByRole('button', { name: 'Cancel' }))
  await waitFor(() => {
    expect(screen.getByLabelText('Add a comment').textContent).toBe('')
  })
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  await write('Add a comment', 'Something else')
  await user.click(await screen.findByRole('button', { name: 'Undo' }))
  await waitFor(() => {
    const { textContent } = screen.getByLabelText('Add a comment')
    expect(textContent).toContain('Not sure about this')
    expect(textContent).toContain('Something else')
  })
})
