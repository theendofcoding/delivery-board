/** Calendar days as plain text, so no time zone can shift a date. */

/** A calendar day, written as YYYY-MM-DD. */
export type Day = string

/** From the first day to the last, both included. */
export type Span = { from: Day; to: Day }

const MS_PER_DAY = 86_400_000

/** Remembers the answers. A schedule asks about the same few hundred days millions of times. */
const remembered = <From, To>(work: (from: From) => To): ((from: From) => To) => {
  const known = new Map<From, To>()
  return (from) => {
    const before = known.get(from)
    if (before !== undefined) {
      return before
    }
    const answer = work(from)
    known.set(from, answer)
    return answer
  }
}

const toNumber = remembered((day: Day): number => Date.parse(`${day}T00:00:00Z`) / MS_PER_DAY)
const toDay = remembered((count: number): Day =>
  new Date(count * MS_PER_DAY).toISOString().slice(0, 10),
)

export const addDays = (day: Day, count: number): Day => toDay(toNumber(day) + count)

/** The same day some months later, or the last day of that month when it is shorter. */
export const addMonths = (day: Day, count: number): Day => {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number)
  const lastDate = new Date(Date.UTC(year, month + count, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + count, Math.min(date, lastDate)))
    .toISOString()
    .slice(0, 10)
}

/** Days from `from` to `to`. Negative when `to` is earlier. */
export const daysBetween = (from: Day, to: Day): number => toNumber(to) - toNumber(from)

export const latest = (one: Day, other: Day): Day => (one > other ? one : other)
export const earliest = (one: Day, other: Day): Day => (one < other ? one : other)

export const isWithin = (day: Day, { from, to }: Span): boolean => from <= day && day <= to

/** Every day of a span, or none when it ends before it starts. */
export const daysOf = ({ from, to }: Span): Day[] =>
  Array.from({ length: Math.max(daysBetween(from, to) + 1, 0) }, (_, index) => addDays(from, index))

export const WORKDAYS_PER_WEEK = 5

/** Monday to Friday. Day 0 of the count was a Thursday. */
export const isWorkday = (day: Day): boolean => {
  const weekday = (toNumber(day) + 4) % 7
  return weekday >= 1 && weekday <= WORKDAYS_PER_WEEK
}

/** This day, or the first working day after it. */
export const nextWorkday = (day: Day): Day => (isWorkday(day) ? day : nextWorkday(addDays(day, 1)))

/** The day it is, or was, in the viewer's own time zone. Adapters use it to read a timestamp. */
export const dayOf = (moment: Date): Day =>
  [
    String(moment.getFullYear()),
    String(moment.getMonth() + 1).padStart(2, '0'),
    String(moment.getDate()).padStart(2, '0'),
  ].join('-')

/** Beyond this, a day without its year could be mistaken for a nearer one. */
const YEAR_NEEDED_AFTER_DAYS = 270

export const formatDay = (day: Day, today: Day): string =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
    ...(Math.abs(daysBetween(today, day)) > YEAR_NEEDED_AFTER_DAYS && { year: 'numeric' }),
  }).format(new Date(`${day}T00:00:00Z`))

/** A timestamp of a tracker, such as "2026-03-31T14:05:00Z", as the day and the time for the viewer. */
export const formatMoment = (moment: string, today: Day): string => {
  const at = new Date(moment)
  const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(at)
  return `${formatDay(dayOf(at), today)}, ${time}`
}
