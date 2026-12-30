import { type PointerEvent, type ReactElement, useEffect, useRef, useState } from 'react'
import { addDays, type Day, daysBetween, earliest, formatDay } from '../core/day.ts'
import type { Issue } from '../core/model.ts'
import { changesIn, type ProgressPoint } from '../core/progress.ts'
import type { Finish } from '../core/staffing.ts'
import { issueHref } from './route.ts'

const HEIGHT = 300
const MARGIN = { top: 28, right: 24, bottom: 28, left: 40 }
/** Keeps a very slow pace from squeezing the chart. */
const MAX_DAYS_AHEAD = 60
/** What a date needs on each side of its middle, in pixels. */
const TICK_ROOM = 48

const niceStep = (max: number): number => {
  const rough = Math.max(max / 4, 1)
  const power = 10 ** Math.floor(Math.log10(rough))
  return ([1, 2, 5, 10].find((factor) => factor * power >= rough) ?? 10) * power
}

const Changed = ({ what, issues }: { what: string; issues: readonly Issue[] }): ReactElement[] =>
  issues.map(({ key, title }) => (
    <div key={key}>
      {what} <a href={issueHref(key)}>{title}</a>
    </div>
  ))

/** Finished work against all known work, day by day. */
export const ProgressChart = ({
  history,
  issues,
  today,
  dueOn,
  finish: range,
}: {
  history: readonly ProgressPoint[]
  issues: readonly Issue[]
  today: Day
  dueOn: Day | null
  finish: Finish | null
}): ReactElement | null => {
  const frameRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<number | null>(null)

  useEffect(() => {
    if (!frameRef.current) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(entry.contentRect.width)
      }
    })
    observer.observe(frameRef.current)
    return () => {
      observer.disconnect()
    }
  }, [])

  const first = history[0]
  const last = history.at(-1)
  if (!first || !last) {
    return null
  }

  const horizon = addDays(last.on, MAX_DAYS_AHEAD)
  const latest = earliest(range?.latest ?? horizon, horizon)
  const end = [last.on, dueOn ?? last.on, range ? latest : last.on, addDays(first.on, 7)].reduce(
    (max, day) => (day > max ? day : max),
  )
  const maximum = Math.max(...history.map((point) => point.total), 1)
  const step = niceStep(maximum)
  const top = Math.ceil((maximum * 1.05) / step) * step

  const plotWidth = Math.max(width - MARGIN.left - MARGIN.right, 0)
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom
  const days = daysBetween(first.on, end)
  const xOf = (day: Day): number => MARGIN.left + (daysBetween(first.on, day) / days) * plotWidth
  const yOf = (value: number): number => MARGIN.top + plotHeight - (value / top) * plotHeight
  const line = (key: 'done' | 'total'): string =>
    history
      .map((point, index) =>
        index === 0
          ? `M${xOf(point.on)},${yOf(point[key])}`
          : `H${xOf(point.on)}V${yOf(point[key])}`,
      )
      .join('')

  /** Where the line from today's progress to a finish day leaves the chart. */
  const reach = (finish: Day | null): string => {
    if (finish !== null && finish <= end) {
      return `${xOf(finish)},${yOf(last.total)}`
    }
    const share = finish === null ? 0 : daysBetween(last.on, end) / daysBetween(last.on, finish)
    return `${xOf(end)},${yOf(last.done + (last.total - last.done) * share)}`
  }
  const expected =
    range === null
      ? null
      : [
          `M${xOf(last.on)},${yOf(last.done)}`,
          reach(range.earliest),
          ...(range.earliest <= end && (range.latest === null || range.latest > end)
            ? [`${xOf(end)},${yOf(last.total)}`]
            : []),
          `${reach(range.latest)}Z`,
        ].join('L')

  const shown = active === null ? undefined : history[Math.min(active, history.length - 1)]
  const isUpToToday = last.on === today
  const tickCount = Math.max(Math.min(Math.floor(plotWidth / 90), days), 1)
  const isDueNearEdge = dueOn !== null && xOf(dueOn) > width - 90

  const pointAt = (event: PointerEvent<SVGSVGElement>): void => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left
    const day = Math.round(((offset - MARGIN.left) / plotWidth) * days)
    setActive(Math.min(Math.max(day, 0), history.length - 1))
  }

  return (
    <figure className="chart">
      <ul className="legend">
        <li className="done">Finished issues</li>
        <li className="total">All known issues</li>
        {dueOn !== null && <li className="planned">Even pace to the end date</li>}
        {range && (
          <li className={range.earliest === range.latest ? 'expected line' : 'expected'}>
            Expected finish
          </li>
        )}
      </ul>
      <div ref={frameRef} className="frame">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`${last.done} of ${last.total} issues finished on ${formatDay(last.on, today)}.`}
          tabIndex={0}
          onPointerDown={pointAt}
          onPointerMove={pointAt}
          onPointerCancel={() => {
            setActive(null)
          }}
          onPointerLeave={(event) => {
            // Lifting a finger also counts as leaving, and would hide the numbers at once.
            if (event.pointerType === 'mouse') {
              setActive(null)
            }
          }}
          onBlur={() => {
            setActive(null)
          }}
          onKeyDown={(event) => {
            const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
            if (move === undefined) {
              return
            }
            event.preventDefault()
            const from = active ?? history.length - 1
            setActive(Math.min(Math.max(from + move, 0), history.length - 1))
          }}
        >
          {Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step).map(
            (value) => (
              <g key={value}>
                <line
                  className="grid"
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={yOf(value)}
                  y2={yOf(value)}
                />
                <text x={MARGIN.left - 8} y={yOf(value) + 4} textAnchor="end">
                  {value}
                </text>
              </g>
            ),
          )}
          {Array.from({ length: tickCount }, (_, index) =>
            addDays(first.on, Math.round((index * days) / tickCount)),
          )
            .filter((day) => !isUpToToday || Math.abs(xOf(day) - xOf(today)) > TICK_ROOM)
            .map((day) => (
              <text key={day} x={xOf(day)} y={HEIGHT - 6} textAnchor="middle">
                {formatDay(day, today)}
              </text>
            ))}
          {isUpToToday && (
            <text className="today" x={xOf(today)} y={HEIGHT - 6} textAnchor="middle">
              Today
            </text>
          )}
          {range && (
            <line
              className="known"
              x1={xOf(last.on)}
              x2={xOf(end)}
              y1={yOf(last.total)}
              y2={yOf(last.total)}
            />
          )}
          {expected !== null && <path className="expected" d={expected} />}
          {dueOn !== null && (
            <path
              className="planned"
              d={`M${xOf(first.on)},${yOf(0)}L${xOf(dueOn)},${yOf(last.total)}`}
            />
          )}
          {dueOn !== null && (
            <g className="due">
              <line x1={xOf(dueOn)} x2={xOf(dueOn)} y1={MARGIN.top} y2={MARGIN.top + plotHeight} />
              <text
                x={xOf(dueOn)}
                y={MARGIN.top - 10}
                textAnchor={isDueNearEdge ? 'end' : 'middle'}
              >
                End date, {formatDay(dueOn, today)}
              </text>
            </g>
          )}
          <path className="area" d={`${line('done')}V${yOf(0)}H${xOf(first.on)}Z`} />
          <path className="total" d={line('total')} />
          <path className="done" d={line('done')} />
          <circle className="total" cx={xOf(last.on)} cy={yOf(last.total)} r={4} />
          <circle className="done" cx={xOf(last.on)} cy={yOf(last.done)} r={4} />
          {shown && (
            <line
              className="cursor"
              x1={xOf(shown.on)}
              x2={xOf(shown.on)}
              y1={MARGIN.top}
              y2={MARGIN.top + plotHeight}
            />
          )}
        </svg>
        <div role="status">
          {shown && (
            <div
              className="tip"
              style={
                xOf(shown.on) > width / 2
                  ? { right: width - xOf(shown.on) + 10 }
                  : { left: xOf(shown.on) + 10 }
              }
            >
              <small>{formatDay(shown.on, today)}</small>
              <span className="done">
                <b>{shown.done}</b> finished
              </span>
              <span className="total">
                <b>{shown.total}</b> in total
              </span>
            </div>
          )}
        </div>
      </div>
      <details>
        <summary>Issues added and finished, day by day</summary>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Finished</th>
                <th>Issues</th>
              </tr>
            </thead>
            <tbody>
              {changesIn(history, issues).map(({ on, done, total, added, finished, reopened }) => (
                <tr key={on}>
                  <td className="day">{formatDay(on, today)}</td>
                  <td>
                    {done} of {total}
                  </td>
                  <td>
                    {on === first.on && 'Started'}
                    <Changed what="Added" issues={added} />
                    <Changed what="Finished" issues={finished} />
                    <Changed what="Reopened" issues={reopened} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}
