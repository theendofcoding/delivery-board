/** The parts of the timeline: one period, from left to right. */
import type { ReactElement } from 'react'
import { addDays, type Day, daysBetween, formatDay } from '../core/day.ts'
import type { Period } from '../core/model.ts'

/** Dates on the timeline are whole weeks apart, and never more than this many. */
const MAX_TICKS = 7
/** A date further right than this, in percent, would run off a phone's screen. */
const LAST_TICK_POSITION = 88

/** Closer to today than this, in percent, a date would run into the word "Today". */
const TICK_ROOM = { before: 11, after: 5 }

const isCrowded = (distance: number): boolean =>
  distance > -TICK_ROOM.before && distance < TICK_ROOM.after

const lengthOf = (period: Period): number => daysBetween(period.startOn, period.endOn) + 1

/** Where a day falls in the period, in percent, kept inside its edges. */
export const positionIn = (period: Period, day: Day): number =>
  Math.min(Math.max((daysBetween(period.startOn, day) / lengthOf(period)) * 100, 0), 100)

/** Places something from the start of one day to the end of another. */
export const spanIn = (period: Period, from: Day, to: Day): { left: string; width: string } => {
  const start = positionIn(period, from)
  return { left: `${start}%`, width: `${positionIn(period, addDays(to, 1)) - start}%` }
}

const isIn = (period: Period, day: Day): boolean => day >= period.startOn && day <= period.endOn

export const Axis = ({ period, today }: { period: Period; today: Day }): ReactElement => {
  const step = Math.ceil(lengthOf(period) / 7 / MAX_TICKS) * 7
  const ticks = Math.ceil(lengthOf(period) / step)
  const hasToday = isIn(period, today)
  return (
    <div className="axis" aria-hidden="true">
      <div className="track">
        {Array.from({ length: ticks }, (_, index) => addDays(period.startOn, index * step))
          .filter((day) => positionIn(period, day) < LAST_TICK_POSITION)
          .map((day) => (
            <span
              key={day}
              className={
                hasToday && isCrowded(positionIn(period, day) - positionIn(period, today))
                  ? 'tick crowded'
                  : 'tick'
              }
              style={{ left: `${positionIn(period, day)}%` }}
            >
              {formatDay(day, today)}
            </span>
          ))}
        {hasToday && (
          <span className="tick now" style={{ left: `${positionIn(period, today)}%` }}>
            Today
          </span>
        )}
      </div>
    </div>
  )
}

export const TodayLine = ({
  period,
  today,
}: {
  period: Period
  today: Day
}): false | ReactElement =>
  isIn(period, today) && (
    <span className="now" aria-hidden="true" style={{ left: `${positionIn(period, today)}%` }} />
  )

/** What the colors and lines of the timeline mean. The styles leave out what is not on screen. */
export const Legend = (): ReactElement => (
  <ul className="key" aria-label="Legend">
    <li data-mark="planned">
      <span className="bar planned" /> Planned
    </li>
    <li data-mark="finished">
      <span className="bar planned">
        <span className="finished" style={{ width: '60%' }} />
      </span>{' '}
      Finished issues
    </li>
    <li data-mark="buffer">
      <span className="bar planned">
        <span className="buffer" style={{ left: '40%' }} />
      </span>{' '}
      Buffer
    </li>
    <li data-mark="open">
      <span className="bar planned open" /> No end date, or goes on after the period
    </li>
    <li data-mark="underway">
      <span className="bar planned underway" /> Started before the period
    </li>
    <li data-mark="loose">
      <span className="bar loose" /> Not planned yet
    </li>
    <li data-mark="late">
      <span className="bar planned" data-health="late" /> Late or likely late
    </li>
    <li data-mark="attention">
      <span className="bar planned" data-health="attention" /> Needs attention
    </li>
    <li data-mark="support">
      <span className="stint" data-kind="support" /> On support
    </li>
    <li data-mark="off">
      <span className="stint" data-kind="off" /> Time off
    </li>
    <li data-mark="gap">
      <span className="gap" /> No project
    </li>
    <li data-mark="elsewhere">
      <span className="bar planned elsewhere" /> Planned in another period or team
    </li>
  </ul>
)
