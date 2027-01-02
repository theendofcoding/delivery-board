/** How issues are linked to each other, and projects to each other. SPEC.md has the rules. */
import { currentStatus, type Issue, plain, type PlannedProject, type Project } from './model.ts'

export const RELATIONS = [
  'blocked-by',
  'blocks',
  'relates-to',
  'duplicate-of',
  'duplicated-by',
] as const
export type Relation = (typeof RELATIONS)[number]

/** What an issue and a project have in common here. */
export type Linked = Pick<Issue | Project, 'id' | 'blockedByIds' | 'relatedIds' | 'duplicateOfId'>

/** Whether the second one cannot go on before the first one is done, or the other way around. */
export const isAboutWaiting = (relation: Relation): boolean =>
  relation === 'blocked-by' || relation === 'blocks'

export const isRelated = (one: Linked, other: Linked, relation: Relation): boolean => {
  switch (relation) {
    case 'blocked-by': {
      return one.blockedByIds.includes(other.id)
    }
    case 'blocks': {
      return other.blockedByIds.includes(one.id)
    }
    case 'relates-to': {
      return one.relatedIds.includes(other.id)
    }
    case 'duplicate-of': {
      return one.duplicateOfId === other.id
    }
    case 'duplicated-by': {
      return other.duplicateOfId === one.id
    }
  }
}

/** The ids on one side once a relation is there, or not anymore. */
export const withRelation = (ids: readonly string[], id: string, isThere: boolean): string[] => [
  ...ids.filter((one) => one !== id),
  ...(isThere ? [id] : []),
]

const blockersOf = ({ blockedByIds }: Linked): readonly string[] => blockedByIds
const originalOf = ({ duplicateOfId }: Linked): readonly string[] =>
  duplicateOfId === null ? [] : [duplicateOfId]

/** Whether the ids that `next` gives lead from one to the other, also through others. */
const doesLeadTo = (
  one: Linked,
  other: Linked,
  next: (from: Linked) => readonly string[],
  all: ReadonlyMap<string, Linked>,
): boolean => {
  const met = new Set<string>()
  const canReachOther = (from: Linked): boolean =>
    next(from).some((id) => {
      if (id === other.id) {
        return true
      }
      const step = all.get(id)
      if (!step || met.has(id)) {
        return false
      }
      met.add(id)
      return canReachOther(step)
    })
  return canReachOther(one)
}

/** It has one original. */
const canBeDuplicate = (one: Linked, original: Linked, all: ReadonlyMap<string, Linked>): boolean =>
  one.duplicateOfId === null && !doesLeadTo(original, one, originalOf, all)

/**
 * Whether someone can add this relation. Two that block each other could never start, and of two
 * duplicates, one has to be the original.
 */
export const canRelate = (
  one: Linked,
  other: Linked,
  relation: Relation,
  all: ReadonlyMap<string, Linked>,
): boolean => {
  if (one.id === other.id || isRelated(one, other, relation)) {
    return false
  }
  switch (relation) {
    case 'blocked-by': {
      return !doesLeadTo(other, one, blockersOf, all)
    }
    case 'blocks': {
      return !doesLeadTo(one, other, blockersOf, all)
    }
    case 'relates-to': {
      return true
    }
    case 'duplicate-of': {
      return canBeDuplicate(one, other, all)
    }
    case 'duplicated-by': {
      return canBeDuplicate(other, one, all)
    }
  }
}

/** What still blocks an issue: other issues that are not done, and projects that are not delivered. */
export const openBlockers = (
  { blockedByIds }: Issue,
  { projects, support }: { projects: readonly PlannedProject[]; support: readonly Issue[] },
): (Issue | Project)[] =>
  // Most issues have none, and a board asks for each of them.
  blockedByIds.length === 0
    ? []
    : [
        ...projects
          .map(({ project }) => project)
          .filter(({ id, finishedOn }) => blockedByIds.includes(id) && finishedOn === null),
        ...[...support, ...projects.flatMap(({ issues }) => issues)].filter(
          (one) => blockedByIds.includes(one.id) && currentStatus(one) !== 'done',
        ),
      ]

/** What is left of the relations of one after another one was deleted. */
export const withoutRelations = (
  { blockedByIds, relatedIds, duplicateOfId }: Linked,
  id: string,
): Omit<Linked, 'id'> => ({
  blockedByIds: withRelation(blockedByIds, id, false),
  relatedIds: withRelation(relatedIds, id, false),
  duplicateOfId: duplicateOfId === id ? null : duplicateOfId,
})

/** Whether someone typed the whole key or number, such as "#12". A search also finds 120 with that. */
const isKeyOf = (text: string, key: string): boolean => {
  const typed = text.trim().toLowerCase()
  const number = /\d+$/u.exec(key)?.[0]
  return typed === key.toLowerCase() || (number !== undefined && typed.replace('#', '') === number)
}

/**
 * Without what a copied link can have at its end: a slash, where someone came from, and a comment. But
 * with `?issue=`, GitHub shows another issue next to the one of the page.
 */
const withoutPlace = (link: string): string =>
  link
    .trim()
    .toLowerCase()
    .replace(/\/?(?:\?(?!.*issue=)[^#]*)?(?:#.*)?$/u, '')

const partsOf = (text: string): string[] =>
  text.split(/[^\p{L}\p{N}]+/u).filter((part) => part !== '')

type Named = Pick<Issue | Project, 'key' | 'title' | 'url'>

/** How close it is to what someone typed, or pasted. 0 is exactly that one, and `null` is not at all. */
const distanceOf = (
  { key, title, url }: Named,
  text: string,
  isKeyEnough: boolean,
): number | null => {
  if (isKeyOf(text, key) || (url !== null && withoutPlace(text) === withoutPlace(url))) {
    return 0
  }
  const name = plain(`${title} ${key}`)
  const typed = plain(text)
  const isInTitle = (word: string): boolean => plain(title).includes(word)
  const typedWords = typed.split(/\s+/u)
  if (
    typedWords.some((word) => !name.includes(word)) ||
    (!isKeyEnough && typedWords.every((word) => !isInTitle(word)))
  ) {
    return null
  }
  const words = partsOf(typed)
  const isFromStart = (part: string): boolean =>
    words.every((word) => partsOf(part).some((one) => one.startsWith(word)))
  const fits = [
    plain(title) === typed.trim(),
    isFromStart(plain(title)),
    // The key has the name of the repository, which all its issues share.
    isFromStart(name),
    true,
  ]
  return fits.indexOf(true) + 1
}

/** Those that fit what someone typed, the closest first. Equal ones keep their order. */
export const matchesOf = <T>(all: readonly T[], text: string, named: (one: T) => Named): T[] => {
  const matches = (isKeyEnough: boolean): { one: T; distance: number }[] =>
    all.flatMap((one) => {
      const distance = distanceOf(named(one), text, isKeyEnough)
      return distance === null ? [] : { one, distance }
    })
  // The name of a repository matches all its issues. Alone, it only counts when no title has a word
  // of what someone typed. A number is in the key too, and that one says more.
  const byTitle = /\d/u.test(text) ? [] : matches(false)
  return (byTitle.length > 0 ? byTitle : matches(true))
    .toSorted((first, second) => first.distance - second.distance)
    .map(({ one }) => one)
}
