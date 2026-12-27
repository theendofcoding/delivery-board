/** The two ways out for a project or an issue that nobody needs anymore, in a menu. */
import { useId, useRef, useState } from 'react'
import type { Issue, Project } from '../core/model.ts'
import { Refusal } from '../ports.ts'
import { takeDrafts } from './drafts.ts'
import { Dialog, plural } from './parts.tsx'
import { issueHref, projectHref } from './route.ts'
import type { Kind } from './Texts.tsx'
import type { Notice, Workspace } from './useWorkspace.ts'

/** Resolves on the next screen. Before, this one would say that what it shows is gone. */
const leaving = (leave: () => void): Promise<void> =>
  new Promise((resolve) => {
    window.addEventListener(
      'hashchange',
      () => {
        resolve()
      },
      { once: true },
    )
    leave()
  })

export const Removal = ({
  kind,
  of: { id, title, canDelete },
  isOver,
  issues = 0,
  effect,
  workspace: { tracker, run },
  onLeave,
}: {
  kind: Kind
  of: Project | Issue
  /** One that is done has nothing left to cancel. */
  isOver: boolean
  /** How many a project has. They stay behind. */
  issues?: number
  /** What it does to the plan, for the message. */
  effect?: Notice
  workspace: Workspace
  /** Goes to another screen. */
  onLeave: () => void
}) => {
  const menuId = useId()
  const menuRef = useRef<HTMLDivElement>(null)
  const [isAsking, setIsAsking] = useState(false)
  const own = plural(issues, 'issue')

  /** It is gone from the screen at once, and comes back when the tracker refuses. */
  const end = async (
    done: 'canceled' | 'deleted',
    save: () => Promise<void>,
    text: string,
    undo?: () => Promise<void>,
  ) => {
    // First, so that leaving does not say that they are not sent.
    const bringBack = takeDrafts(id)
    await leaving(onLeave)
    const saving: Promise<boolean> = run(
      () =>
        save().catch((reason: unknown) => {
          // Before the message, which leads to them.
          bringBack()
          console.error(reason)
          // On another screen by now, someone has to know what is back.
          throw new Refusal(`“${title}” could not be ${done}, so it is back.`, {
            text: `Open ${kind}`,
            href: kind === 'issue' ? issueHref(id) : projectHref(id),
          })
        }),
      {
        ...effect,
        text: `${text} ${effect?.text ?? ''}`.trim(),
        ...(undo && {
          undo: () => {
            bringBack()
            // Without anything to undo, a tracker could give it another status than it has.
            const undoSaved = async () => {
              if (await saving) await undo()
            }
            return run(undoSaved, undefined, { id, isGone: false })
          },
        }),
      },
      { id, isGone: true },
    )
  }

  if (isOver && !canDelete) return null
  const label = `More for this ${kind}`
  return (
    <>
      <button
        type="button"
        className="quiet square"
        popoverTarget={menuId}
        aria-label={label}
        title={label}
      >
        ⋯
      </button>
      <div ref={menuRef} id={menuId} popover="auto" className="menu">
        {!isOver && (
          <button
            type="button"
            onClick={() =>
              void end(
                'canceled',
                () => tracker.cancel(id),
                `Canceled “${title}”. It stays in ${tracker.name}${issues > 0 ? `, with its ${own}` : ''}.`,
                () => tracker.restore(id),
              )
            }
          >
            Cancel {kind}
            <small>Leaves this tool, stays in {tracker.name}</small>
          </button>
        )}
        {canDelete && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              // Then the focus is on the button that stays, and comes back to it.
              menuRef.current?.hidePopover()
              setIsAsking(true)
            }}
          >
            Delete {kind}…<small>Leaves {tracker.name} too, for good</small>
          </button>
        )}
      </div>
      {isAsking && (
        <Dialog
          title={`Delete “${title}”?`}
          closeText={null}
          onClose={() => {
            setIsAsking(false)
          }}
        >
          <p>
            Its description and comments go with it, and nobody can bring them back.
            {issues > 0 &&
              ` Its ${own} ${issues === 1 ? 'stays' : 'stay'} in ${tracker.name}, but not here.`}
          </p>
          <div className="actions answers">
            {/* The safe one has the focus first. */}
            <button
              type="button"
              data-first
              onClick={() => {
                setIsAsking(false)
              }}
            >
              Keep it
            </button>
            <button
              type="button"
              className="primary danger"
              onClick={() => void end('deleted', () => tracker.remove(id), `Deleted “${title}”.`)}
            >
              Delete {kind}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
