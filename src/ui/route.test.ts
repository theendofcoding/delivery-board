import { expect, it } from 'vitest'
import {
  boardHref,
  issueHref,
  issuesHref,
  NOBODY,
  parseRoute,
  planHref,
  projectHref,
  slugFor,
  teamHref,
} from './route.ts'

it.each(['DEMO-101', 'my-repo#12', 'Org/Repo#7', 'BOARD-1'])(
  'links to %s and finds it again',
  (key) => {
    const slug = slugFor(key)
    expect(projectHref(key)).toMatch(/^#[a-z0-9-]+$/u)
    expect(parseRoute(projectHref(key))).toStrictEqual({ view: 'project', slug })
    expect(parseRoute(issuesHref(key))).toStrictEqual({
      view: 'issues',
      slug,
      who: null,
      taker: null,
    })
    expect(parseRoute(issuesHref(key, { who: ['Ana_1'], taker: 'Wei' }))).toStrictEqual({
      view: 'issues',
      slug,
      who: 'ana-1',
      taker: 'wei',
    })
    expect(parseRoute(issueHref(key))).toStrictEqual({ view: 'issue', slug })
  },
)

it('links to a team and a period', () => {
  const slug = 'core-2027-01-01'
  expect(parseRoute(planHref(slug, 'priority'))).toStrictEqual({
    view: 'plan',
    by: 'priority',
    slug,
  })
  expect(parseRoute(planHref(slug, 'person'))).toStrictEqual({ view: 'plan', by: 'person', slug })
  expect(parseRoute(teamHref('core'))).toStrictEqual({ view: 'team', slug: 'core' })
  expect(parseRoute(boardHref('core'))).toStrictEqual({
    view: 'board',
    slug: 'core',
    who: null,
    projects: null,
    taker: null,
  })
  expect(parseRoute(boardHref('core', { who: [NOBODY], taker: 'Ana_1' }))).toStrictEqual({
    view: 'board',
    slug: 'core',
    who: 'nobody',
    projects: null,
    taker: 'ana-1',
  })
  const link = boardHref('core', { who: ['Ana_1', 'Wei'], projectIds: ['Repo#1', 'Repo#2'] })
  expect(link).toMatch(/^#[a-z0-9-]+$/u)
  expect(parseRoute(link)).toStrictEqual({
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
    expect(parseRoute(hash)).toStrictEqual(plan)
  }
  expect(parseRoute('#board')).toStrictEqual({
    view: 'board',
    slug: null,
    who: null,
    projects: null,
    taker: null,
  })
})
