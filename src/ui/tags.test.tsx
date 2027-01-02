// @vitest-environment happy-dom
/** Tags people in the texts of an issue. */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import type { Editor } from '@tiptap/react'
import { expect, it, vi } from 'vitest'
import { issueHref } from './route.ts'
import { firstOf, open, pause, services, setUp, typeIn } from './testing.tsx'

setUp()

const TITLE = 'Remove personal data from exports'
type OpenIssue = {
  user: UserEvent
  id: string
  /** The last comment that the tracker has now. */
  last: () => Promise<string | undefined>
}
const openIssue = async (): Promise<OpenIssue> => {
  const { issues } = await services.tracker.load()
  const id = issues.find(({ title }) => title === TITLE)?.id ?? ''
  const user = await open(issueHref(id), TITLE)
  await screen.findByText('Tom Becker', { selector: 'strong' })
  const last = async (): Promise<string | undefined> =>
    (await services.tracker.loadDetails(id, 100)).comments.at(-1)?.text
  return { user, id, last }
}
const FIELD = 'Add a comment'
const list = (): HTMLElement => screen.getByRole('listbox', { name: 'People to tag' })
const names = (): string[] =>
  within(list())
    .getAllByRole('option')
    .map(({ textContent }) => textContent)
const expectNoList = (): void => {
  expect(screen.queryByRole('listbox')).toBeNull()
}

it('offers the team after an “@”, and puts in who someone chooses with the keys', async () => {
  const { user, last } = await openIssue()
  await typeIn(FIELD, 'Hi @')
  expect(names().slice(0, 2)).toStrictEqual(['Priya Nairpriya-nair', 'Marc Tremblaymarc-tremblay'])
  await typeIn(FIELD, 'marc')
  expect(names()).toStrictEqual(['Marc Tremblaymarc-tremblay'])
  await user.keyboard('{Enter}')
  expectNoList()
  const field = screen.getByLabelText(FIELD)
  expect(field.querySelector('.tag')?.textContent).toBe('@marc-tremblay')
  await typeIn(FIELD, 'look')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await waitFor(async () => {
    expect(await last()).toBe('Hi @marc-tremblay look')
  })
  await screen.findByText('@marc-tremblay', { selector: '.comments .tag' })
})

it('goes through the list with the arrows, and says so to a screen reader', async () => {
  const { user } = await openIssue()
  await typeIn(FIELD, '@')
  const field = screen.getByLabelText(FIELD)
  const chosen = (): HTMLElement => within(list()).getByRole('option', { selected: true })
  expect(field.getAttribute('aria-activedescendant')).toBe(chosen().id)
  await user.keyboard('{ArrowDown}')
  expect(chosen().textContent).toContain('Marc Tremblay')
  expect(field.getAttribute('aria-activedescendant')).toBe(chosen().id)
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(chosen()).toBe(within(list()).getAllByRole('option').at(-1))
  await user.click(within(list()).getByRole('option', { name: /Ana Souza/u }))
  expect(field.textContent).toBe('@ana-souza ')
  expect(field.hasAttribute('aria-activedescendant')).toBe(false)
})

it('also finds someone in the tracker without any work here', async () => {
  await openIssue()
  await typeIn(FIELD, '@tomas')
  expectNoList()
  await screen.findByRole('option', { name: /Tomás Rivera/u })
})

it('closes only the list with Escape, and leaves it closed for that name', async () => {
  const user = await open('#board-core', 'Core team board')
  await user.click(screen.getByRole('button', { name: TITLE }))
  await typeIn(FIELD, '@')
  expect(names().length).toBeGreaterThan(0)
  await user.keyboard('{Escape}')
  expectNoList()
  screen.getByRole('dialog')
  await typeIn(FIELD, 'a')
  expectNoList()
  await typeIn(FIELD, ' @a')
  expect(names().length).toBeGreaterThan(0)
})

it.each(['me@a', 'a / b', '@types/', '@nobody-here'])('has no list for “%s”', async (text) => {
  await openIssue()
  await typeIn(FIELD, text)
  expectNoList()
})

it('opens the list from the toolbar', async () => {
  const { user } = await openIssue()
  await typeIn(FIELD, 'Ask')
  const editor = screen.getByLabelText(FIELD).closest<HTMLElement>('.editor')
  if (!editor) {
    throw new Error('No editor')
  }
  await user.click(within(editor).getByRole('button', { name: 'Tag someone' }))
  expect(names().length).toBeGreaterThan(0)
  await user.keyboard('{Tab}')
  expect(screen.getByLabelText(FIELD).textContent).toBe('Ask @priya-nair ')
})

it('marks only who the tracker says is tagged, and nothing in code', async () => {
  const { id } = await openIssue()
  await services.tracker.addComment(
    id,
    'Ask @ana-souza, not @types/node or `@tom-becker`\n\n```\n@wei-chen\n```',
  )
  fireEvent(document, new Event('visibilitychange'))
  const text = await screen.findByText(/^Ask/u)
  const tags = [...(text.closest('.formatted')?.querySelectorAll('.tag') ?? [])]
  expect(tags.map(({ textContent }) => textContent)).toStrictEqual(['@ana-souza'])
  expect(text.textContent).toBe('Ask @ana-souza, not @types/node or @tom-becker')
})

it('goes on without the tracker when it cannot search', async () => {
  const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await openIssue()
  vi.spyOn(services.tracker, 'findPeople').mockRejectedValue(new Error('Offline'))
  await typeIn(FIELD, '@marc')
  await waitFor(() => {
    expect(failed).toHaveBeenCalled()
  })
  expect(names()).toStrictEqual(['Marc Tremblaymarc-tremblay'])
})

it('leaves the chosen words in place when someone tags from the toolbar, and has no tags in code', async () => {
  const { user } = await openIssue()
  await typeIn(FIELD, 'Ask Marc')
  const field = screen.getByLabelText<HTMLElement & { editor?: Editor }>(FIELD)
  const { editor } = field
  const button = (): HTMLElement =>
    within(field.closest<HTMLElement>('.editor') ?? document.body).getByRole('button', {
      name: 'Tag someone',
    })
  act(() => {
    editor?.commands.setTextSelection({ from: 5, to: 9 })
  })
  await user.click(button())
  expect(field.textContent).toBe('Ask Marc @')
  await user.keyboard('{Escape}')
  act(() => {
    editor?.commands.toggleCodeBlock()
  })
  await waitFor(() => {
    expect(button().getAttribute('aria-disabled')).toBe('true')
  })
  await user.click(button())
  expect(field.textContent).toBe('Ask Marc @')
})

it('has no list in the middle of a name, and marks someone without work here in the editor', async () => {
  const { user, id } = await openIssue()
  await services.tracker.addComment(id, '@grace-okafor yes')
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByText('@grace-okafor')
  await user.click(firstOf(screen.getAllByRole('button', { name: 'Edit your comment' })))
  const field = screen.getByLabelText<HTMLElement & { editor?: Editor }>('Your comment')
  expect(field.querySelector('.tag')?.textContent).toBe('@grace-okafor')
  act(() => {
    field.focus()
    field.editor?.commands.setTextSelection(3)
  })
  await typeIn('Your comment', 'r')
  expectNoList()
})

it('opens the list for an “@” right before a word, also from the toolbar', async () => {
  const { user } = await openIssue()
  await typeIn(FIELD, 'please')
  const field = screen.getByLabelText<HTMLElement & { editor?: Editor }>(FIELD)
  const goToStart = (): void => {
    act(() => {
      field.editor?.commands.setTextSelection(1)
    })
  }
  goToStart()
  await typeIn(FIELD, '@')
  await typeIn(FIELD, 'marc')
  await user.keyboard('{Enter}')
  expect(field.textContent).toBe('@marc-tremblay please')
  goToStart()
  const editor = within(field.closest<HTMLElement>('.editor') ?? document.body)
  await user.click(editor.getByRole('button', { name: 'Tag someone' }))
  await user.click(within(list()).getByRole('option', { name: /Ana Souza/u }))
  expect(field.textContent).toBe('@ana-souza @marc-tremblay please')
})

it('shows whoever the tracker finds, and undoes only the choice', async () => {
  const { user } = await openIssue()
  const jo = { id: 'jo', name: 'jsmith', handle: 'jsmith' }
  vi.spyOn(services.tracker, 'findPeople').mockResolvedValue([jo])
  await typeIn(FIELD, 'Hi @smith')
  await user.click(await screen.findByRole('option', { name: 'jsmith' }))
  const field = screen.getByLabelText<HTMLElement & { editor?: Editor }>(FIELD)
  expect(field.textContent).toBe('Hi @jsmith ')
  act(() => {
    field.editor?.commands.undo()
  })
  expect(field.textContent).toBe('Hi @smith')
})

it('replaces the whole name when someone corrects it in the middle', async () => {
  const { user } = await openIssue()
  await typeIn(FIELD, 'Hi @mrc')
  const field = screen.getByLabelText<HTMLElement & { editor?: Editor }>(FIELD)
  act(() => {
    field.editor?.commands.setTextSelection(6)
  })
  await typeIn(FIELD, 'a')
  await user.keyboard('{Enter}')
  expect(field.textContent).toBe('Hi @marc-tremblay ')
})

it('keeps the first one first when the tracker finds more people', async () => {
  const { user } = await openIssue()
  const { people } = await services.planStore.load()
  const priya = people.find(({ name }) => name === 'Priya Nair')
  if (!priya) {
    throw new Error('No Priya')
  }
  vi.spyOn(services.tracker, 'findPeople').mockResolvedValue([priya])
  await typeIn(FIELD, '@tom')
  await screen.findByRole('option', { name: /Priya Nair/u })
  await user.keyboard('{Enter}')
  expect(screen.getByLabelText(FIELD).textContent).toBe('@tom-becker ')
})

it.each(['typing', 'the toolbar'])('tags someone after a pasted link with %s', async (way) => {
  const { user, last } = await openIssue()
  const address = 'https://example.com/pr/1'
  const field = await screen.findByLabelText(FIELD)
  act(() => {
    field.focus()
  })
  fireEvent.paste(field, {
    clipboardData: { files: [], getData: (type: string) => (type === 'text/plain' ? address : '') },
  })
  await screen.findByRole('link', { name: address })
  if (way === 'typing') {
    for (const letter of ' @') {
      await typeIn(FIELD, letter)
    }
  } else {
    const editor = within(field.closest<HTMLElement>('.editor') ?? document.body)
    await user.click(editor.getByRole('button', { name: 'Tag someone' }))
  }
  await typeIn(FIELD, 'marc')
  await user.keyboard('{Enter}')
  await typeIn(FIELD, 'please review')
  await user.click(screen.getByRole('button', { name: 'Comment' }))
  await waitFor(async () => {
    expect(await last()).toBe(`${address} @marc-tremblay please review`)
  })
})

it('marks nobody in a link', async () => {
  const { id } = await openIssue()
  await services.tracker.addComment(id, 'See [@ana-souza](https://example.com)')
  fireEvent(document, new Event('visibilitychange'))
  const link = await screen.findByRole('link', { name: '@ana-souza' })
  expect(link.querySelector('.tag')).toBeNull()
})

it('finds a name with a hyphen, letter by letter', async () => {
  const { user } = await openIssue()
  const marie = { id: 'marie', name: 'Marie-Ève Roy', handle: 'mroy' }
  const find = vi.spyOn(services.tracker, 'findPeople').mockResolvedValue([marie])
  await typeIn(FIELD, '@marie')
  await screen.findByRole('option', { name: /Marie-Ève Roy/u })
  find.mockResolvedValue([])
  for (const letter of '-eve') {
    await typeIn(FIELD, letter)
    expect(within(list()).getAllByRole('option')).toHaveLength(1)
  }
  await user.keyboard('{Enter}')
  expect(screen.getByLabelText(FIELD).textContent).toBe('@mroy ')
})

it('lists everyone who matches, and says how many', async () => {
  await openIssue()
  const many = Array.from({ length: 30 }, (_, index) => ({
    id: `many-${index}`,
    name: `Zoe ${index}`,
    handle: `zoe-${index}`,
  }))
  vi.spyOn(services.tracker, 'findPeople').mockResolvedValue(many)
  await typeIn(FIELD, '@zoe')
  await screen.findByText(/^30 people to tag/u)
  expect(within(list()).getAllByRole('option')).toHaveLength(30)
})

it('shows who someone is with a click on their tag, or on their name', async () => {
  vi.spyOn(services.tracker, 'profileOf').mockImplementation((handle) => ({
    url: `https://example.com/${handle}`,
    imageUrl: null,
  }))
  const { user } = await openIssue()
  await user.click(await screen.findByRole('button', { name: '@tom-becker' }))
  const tom = within(screen.getByLabelText('Tom Becker', { selector: '[popover]' }))
  tom.getByText('Core team')
  tom.getByRole('link', { name: 'Copy existing files' })
  // That is the issue they are in.
  expect(tom.queryByRole('link', { name: TITLE })).toBeNull()
  expect(tom.getByRole('link', { name: 'See their board' })).toHaveProperty(
    'hash',
    '#board-core--person-3',
  )
  expect(tom.getByRole('link', { name: 'GitHub profile' })).toHaveProperty(
    'href',
    'https://example.com/tom-becker',
  )
  await user.click(screen.getByRole('button', { name: 'Priya Nair' }))
  const priya = within(screen.getByLabelText('Priya Nair', { selector: '[popover]' }))
  priya.getByText(/^Core team, on support until/u)
  expect(screen.queryByLabelText('Tom Becker', { selector: '[popover]' })).toBeNull()
})

it('has no card for a bot, and shows a letter when a picture does not load', async () => {
  vi.spyOn(services.tracker, 'profileOf').mockImplementation((handle) => ({
    url: null,
    imageUrl: `https://example.com/${handle}.png`,
  }))
  const load = services.tracker.loadDetails
  vi.spyOn(services.tracker, 'loadDetails').mockImplementation(async (id, count) => {
    const details = await load(id, count)
    const comments = details.comments.map((one, index) =>
      index === 0 ? { ...one, author: 'dependabot', authorHandle: null } : one,
    )
    return { ...details, comments }
  })
  const { issues } = await services.tracker.load()
  await open(issueHref(issues.find(({ title }) => title === TITLE)?.id ?? ''), TITLE)
  const bot = (await screen.findByText('dependabot')).closest('li')
  expect(bot?.querySelector('.author')).toBeNull()
  expect(bot?.querySelector('.face')?.textContent).toBe('d')
  const priya = screen.getByRole('button', { name: 'Priya Nair' }).closest('li')
  const picture = priya?.querySelector('img')
  if (!picture) {
    throw new Error('No picture')
  }
  expect(picture.src).toBe('https://example.com/priya-nair.png')
  fireEvent.error(picture)
  expect(priya?.querySelector('.face')?.textContent).toBe('P')
})

it('keeps the issues of someone folded, says how many there are, and has the name of someone without work here', async () => {
  const { issues } = await services.tracker.load()
  const others = issues.filter(
    ({ assigneeId, title }) => assigneeId !== 'person-3' && title !== TITLE,
  )
  for (const { id } of others.slice(0, 4)) {
    await services.tracker.updateIssue(id, { assigneeId: 'person-3' })
    await services.tracker.moveIssue(id, 'in-progress')
  }
  const load = services.tracker.loadDetails
  vi.spyOn(services.tracker, 'loadDetails').mockImplementation(async (id, count) => {
    const details = await load(id, count)
    const [first, ...rest] = details.comments
    if (!first) {
      throw new Error('No comment')
    }
    return {
      ...details,
      comments: [{ ...first, author: 'Olga Weber', authorHandle: 'olga' }, ...rest],
    }
  })
  const user = await open(issueHref(issues.find(({ title }) => title === TITLE)?.id ?? ''), TITLE)
  await user.click(await screen.findByRole('button', { name: '@tom-becker' }))
  const tom = within(screen.getByLabelText('Tom Becker', { selector: '[popover]' }))
  // The one that is open is one of theirs too.
  const summary = tom.getByText('Working on 5 other issues')
  expect(summary.closest('details')?.open).toBe(false)
  await user.click(summary)
  expect(summary.closest('details')?.open).toBe(true)
  expect(tom.getAllByRole('listitem').length).toBe(5)
  // Folding it does not close the card.
  await user.click(summary)
  await pause(50)
  tom.getByText('@tom-becker')
  await user.click(screen.getByRole('button', { name: 'Olga Weber' }))
  const olga = within(screen.getByLabelText('Olga Weber', { selector: '[popover]' }))
  olga.getByText('@olga')
  expect(olga.queryAllByRole('link')).toStrictEqual([])
})
