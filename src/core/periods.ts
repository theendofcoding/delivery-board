/** Finding the right period. A team never has to create one: the next ones follow from its last. */
import { addDays, addMonths, type Day, daysBetween, isWorkday } from './day.ts'
import type { Period, PeriodLength, PlannedProject, StoredPeriod, Team } from './model.ts'
import { isAbove } from './planning.ts'

const inOrder = <T extends StoredPeriod>(periods: readonly T[]): T[] =>
  periods.toSorted((one, other) => one.startOn.localeCompare(other.startOn))

/** The period that includes today, or else the next one, or else the last one. */
export const currentPeriod = (periods: readonly Period[], today: Day): Period | undefined => {
  const sorted = inOrder(periods)
  return sorted.find((one) => today <= one.endOn) ?? sorted.at(-1)
}

/** Projects of the team that outlived their period, and still need a place in the plan. */
export const leftOver = (
  projects: readonly PlannedProject[],
  teamId: string,
  today: Day,
): PlannedProject[] =>
  projects
    .filter(
      ({ project, period }) =>
        project.finishedOn === null && period?.teamId === teamId && period.endOn < today,
    )
    .toSorted((one, other) => (isAbove(one, other) ? -1 : 1))

/** The last day of a period that starts on this day. */
const endOf = (startOn: Day, { count, unit }: PeriodLength): Day =>
  addDays(unit === 'month' ? addMonths(startOn, count) : addDays(startOn, count), -1)

/** In whole months when it fits, because months are not equally long. Otherwise in days. */
export const lengthOf = ({
  startOn,
  endOn,
}: Pick<StoredPeriod, 'startOn' | 'endOn'>): PeriodLength => {
  for (let count = 1; count <= 12; count += 1) {
    const length: PeriodLength = { count, unit: 'month' }
    if (endOf(startOn, length) === endOn) {
      return length
    }
  }
  const days = daysBetween(startOn, endOn) + 1
  // Monday to Friday means whole weeks. Otherwise the next ones would start on other days.
  const isUpToFriday = days % 7 === 5 && isWorkday(endOn) && !isWorkday(addDays(endOn, 1))
  const length: PeriodLength = { count: isUpToFriday ? days + 2 : days, unit: 'day' }
  return length
}

/** Whether a period is as long as the ones that follow it will be. */
export const isUsualLength = (
  { startOn, endOn }: Pick<StoredPeriod, 'startOn' | 'endOn'>,
  team: Team,
): boolean => {
  const { count, unit } = lengthOf({ startOn, endOn })
  const usual = team.periodLength
  return endOf(startOn, usual) === endOn || (count === usual.count && unit === usual.unit)
}

/** With less than this share of it left, a first plan is about the period after it. */
const MIN_SHARE_LEFT = 0.25

/** Whether hardly anything of a period is left. */
const isNearlyOver = (startOn: Day, endOn: Day, today: Day): boolean =>
  daysBetween(today, endOn) + 1 < (daysBetween(startOn, endOn) + 1) * MIN_SHARE_LEFT

/** A first period starts with the quarter. */
const firstDay = (today: Day): Day => {
  const [year = '', month = ''] = today.split('-', 2)
  const quarter = Math.ceil(Number(month) / 3)
  return `${year}-${String(quarter * 3 - 2).padStart(2, '0')}-01`
}

/** "Q1 2027" for a quarter of the calendar. Otherwise the one after the last. */
const nameFor = (startOn: Day, length: PeriodLength, last = ''): string => {
  const [year = '', month = '', date = ''] = startOn.split('-', 3)
  const isQuarterly = length.unit === 'month' && length.count === 3
  if (isQuarterly && date === '01' && Number(month) % 3 === 1) {
    return `Q${Math.ceil(Number(month) / 3)} ${year}`
  }
  const [, quarter, quarterYear] = /^Q([1-4]) (\d{4})$/u.exec(last) ?? []
  if (isQuarterly && quarter !== undefined && quarterYear !== undefined) {
    return quarter === '4'
      ? `Q1 ${Number(quarterYear) + 1}`
      : `Q${Number(quarter) + 1} ${quarterYear}`
  }
  const [, words = 'Cycle ', number = '0'] = /^(\D*)(\d{1,3})$/u.exec(last) ?? []
  return `${words}${Number(number) + 1}`
}

/** The name of a period once new ones get this length. One that a person has typed stays. */
export const nameWithLength = (
  { name, startOn, team }: Period,
  previous: Period | undefined,
  length: PeriodLength,
): string =>
  name === nameFor(startOn, team.periodLength, previous?.name)
    ? nameFor(startOn, length, previous?.name)
    : name

/**
 * The periods that nobody has used yet: the one for today, if there is none, and one more after the
 * last. A new team that starts at the end of a quarter begins with the next one. They are stored once
 * something is saved in them. Until then, they follow the team's settings.
 */
const upcoming = (team: Team, stored: readonly StoredPeriod[], today: Day): StoredPeriod[] => {
  const { id: teamId, periodLength } = team
  const added: StoredPeriod[] = []
  // A period keeps its id when its first day moves, so another one can have this id already.
  const newId = (id: string): string =>
    stored.some((one) => one.id === id) ? newId(`${id}-2`) : id
  let last = inOrder(stored).at(-1)
  let startOn = last ? addDays(last.endOn, 1) : firstDay(today)
  // Nobody used the periods in between, so they are left out.
  while (endOf(startOn, periodLength) < today) {
    startOn = addDays(endOf(startOn, periodLength), 1)
  }
  if (!last && isNearlyOver(startOn, endOf(startOn, periodLength), today)) {
    startOn = addDays(endOf(startOn, periodLength), 1)
  }
  while (added.every((one) => one.startOn <= today)) {
    const name = nameFor(startOn, periodLength, last?.name)
    const endOn = endOf(startOn, periodLength)
    last = { id: newId(`${teamId}-${startOn}`), teamId, name, startOn, endOn, turns: [] }
    added.push(last)
    startOn = addDays(endOn, 1)
  }
  return added
}

/** Every period of every team, oldest first, with the ones that are only there to be used. */
export const allPeriods = (
  teams: readonly Team[],
  stored: readonly StoredPeriod[],
  today: Day,
): { periods: Period[]; unused: StoredPeriod[] } => {
  const own = (team: Team): StoredPeriod[] => stored.filter(({ teamId }) => teamId === team.id)
  const unused = teams.flatMap((team) => upcoming(team, own(team), today))
  const periods = teams.flatMap((team) =>
    inOrder([...own(team), ...unused.filter(({ teamId }) => teamId === team.id)]).map((one) => ({
      ...one,
      team,
    })),
  )
  return { periods, unused }
}
