import { expect, it } from 'vitest'
import {
  boardHref,
  projectHref,
  NOBODY,
  parseRoute,
  planHref,
  slugFor,
  teamHref,
  issueHref,
  issuesHref,
} from './route.ts'

it.each(['DEMO-101', 'my-repo#12', 'Org/Repo#7', 'BOARD-1'])(
  'links to %s and finds it again',
  (key) => {
    const slug = slugFor(key)
    expect(projectHref(key)).toMatch(/^#[a-z0-9-]+$/)
    expect(parseRoute(projectHref(key))).toEqual({ view: 'project', slug })
    expect(parseRoute(issuesHref(key))).toEqual({ view: 'issues', slug, who: null, taker: null })
    expect(parseRoute(issuesHref(key, { who: ['Ana_1'], taker: 'Wei' }))).toEqual({
      view: 'issues',
      slug,
      who: 'ana-1',
      taker: 'wei',
    })
    expect(parseRoute(issueHref(key))).toEqual({ view: 'issue', slug })
  },
)

it('links to a team and a period', () => {
  const slug = 'core-2027-01-01'
  expect(parseRoute(planHref(slug, 'priority'))).toEqual({ view: 'plan', by: 'priority', slug })
  expect(parseRoute(planHref(slug, 'person'))).toEqual({ view: 'plan', by: 'person', slug })
  expect(parseRoute(teamHref('core'))).toEqual({ view: 'team', slug: 'core' })
  expect(parseRoute(boardHref('core'))).toEqual({
    view: 'board',
    slug: 'core',
    who: null,
    projects: null,
    taker: null,
  })
  expect(parseRoute(boardHref('core', { who: [NOBODY], taker: 'Ana_1' }))).toEqual({
    view: 'board',
    slug: 'core',
    who: 'nobody',
    projects: null,
    taker: 'ana-1',
  })
  const link = boardHref('core', { who: ['Ana_1', 'Wei'], projectIds: ['Repo#1', 'Repo#2'] })
  expect(link).toMatch(/^#[a-z0-9-]+$/)
  expect(parseRoute(link)).toEqual({
    view: 'board',
    slug: 'core',
    who: 'ana-1--wei',
    projects: 'repo-1--repo-2',
    taker: null,
  })
})

it('falls back to the plan', () => {
  const plan = { view: 'plan', by: 'priority', slug: null }
  for (const hash of ['', '#', '#plan', '#project', '#issue', '#anything-else', '#Not a link']) {
    expect(parseRoute(hash)).toEqual(plan)
  }
  expect(parseRoute('#board')).toEqual({
    view: 'board',
    slug: null,
    who: null,
    projects: null,
    taker: null,
  })
})
