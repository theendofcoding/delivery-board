/** The people on a team, its settings, and when each of them is away or on support. */
import { addDays, type Day, isWithin, latest, type Span } from './day.ts'
import type { Member, Period, Team, Turn } from './model.ts'

/** What a new team starts with. */
export const DEFAULT_SETTINGS: Omit<Team, 'id' | 'name' | 'members'> = {
  periodLength: { count: 3, unit: 'month' },
  projectsAtOnce: 2,
  bufferShare: 0.2,
  supportPeople: 1,
  supportWeeks: 2,
}

export const defaultMember = (personId: string): Member => ({
  personId,
  projectsAtOnce: null,
  takesTurns: true,
  timeOff: [],
})

export const projectLimit = ({ members, projectsAtOnce }: Team, personId: string): number =>
  members.find((one) => one.personId === personId)?.projectsAtOnce ?? projectsAtOnce

/** A person's time off, also when it was added on another team. */
export const timeOffOf = (personId: string, periods: readonly Period[]): Span[] =>
  [...new Set(periods.map(({ team }) => team))].flatMap(({ members }) =>
    members.filter((one) => one.personId === personId).flatMap(({ timeOff }) => timeOff),
  )

/** A person's support turns in every period, unless its rotation is off. */
export const turnsOf = (personId: string, periods: readonly Period[]): Turn[] =>
  periods
    .filter(({ team }) => team.supportPeople > 0)
    .flatMap(({ turns }) => turns.filter(({ personIds }) => personIds.includes(personId)))

/**
 * When someone is on support. Turns that follow each other are one stretch: a person who is alone
 * in the rotation has them all.
 */
export const supportOf = (personId: string, periods: readonly Period[]): Span[] =>
  turnsOf(personId, periods)
    .toSorted((one, other) => one.from.localeCompare(other.from))
    .reduce<Span[]>((all, { from, to }) => {
      const last = all.at(-1)
      return !last || from > addDays(last.to, 1)
        ? [...all, { from, to }]
        : [...all.slice(0, -1), { from: last.from, to: latest(last.to, to) }]
    }, [])

export const isInOneOf = (spans: readonly Span[], day: Day): boolean =>
  spans.some((span) => isWithin(day, span))
