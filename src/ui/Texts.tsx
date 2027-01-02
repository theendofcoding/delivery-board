/** The description and the comments of a project or an issue, which both have the same. */
import { type ReactElement, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { formatMoment } from '../core/day.ts'
import type { Comment, Issue, Project, Team } from '../core/model.ts'
import { isNormalizedError, noThrow } from '../noThrow.ts'
import type { NewImage, Tracker } from '../ports.ts'
import {
  commentKey,
  descriptionKey,
  draftOf,
  editKey,
  hasEdits,
  keepDraft,
  showChange,
  useLatest,
} from './drafts.ts'
import { Fold } from './Fold.tsx'
import { Formatted, type OnPerson } from './Formatted.tsx'
import { hasImages, withChecked } from './formatting.ts'
import { useFocusAfter } from './parts.tsx'
import { Face, PersonCard, type Shown } from './PersonCard.tsx'
import { focusSoon, issueHref, parseRoute, projectHref, slugFor } from './route.ts'
import { TextEditor } from './TextEditor.tsx'
import { noChange, type Notice, type Outcome, type Workspace } from './useWorkspace.ts'

export type Kind = 'project' | 'issue'

type Details = Awaited<ReturnType<Tracker['loadDetails']>>
/**
 * In milliseconds since the page opened: when the comments were asked for, and when the addresses of
 * the images came.
 */
type Loaded = Details & { askedAt: number; at: number }

/** How many comments show at first, and how many more each time that someone asks. */
const FIRST = 5
const MORE = 20

const ONE_MINUTE = 60_000
/** Private images have an address that lasts five minutes in GitHub. */
const STILL_VALID = 4 * ONE_MINUTE
const hasSameImages = (one: Details, other: Details): boolean => {
  const imagesOf = ({ imageUrls }: Details): string => JSON.stringify(Object.keys(imageUrls))
  return imagesOf(one) === imagesOf(other)
}
const NO_IMAGES: Record<string, string> = {}
const NOBODY_TAGGED: string[] = []
/** What was loaded last, so that an issue looks the same at once when it gets the whole page. */
const lastLoaded = new WeakMap<Workspace['tracker'], Map<string, Loaded>>()

const openDetails = new Set<() => Promise<unknown>>()
/** For those that are on screen. */
export const reload = async (): Promise<void> => {
  await Promise.all([...openDetails].map(async (load) => load()))
}

type Answer = 'loaded' | 'failed'

type LatestDetails = {
  details: Loaded | null
  hasFailed: boolean
  showOlder: () => Promise<Answer>
}

/** The comments, and where the images are. Someone else can write one meanwhile. */
const useDetails = (id: string, { tracker }: Workspace): LatestDetails => {
  const [details, setDetails] = useState<Loaded | null>(() => {
    const last = lastLoaded.get(tracker)?.get(id)
    return last && performance.now() - last.at < STILL_VALID ? last : null
  })
  const [hasFailed, setHasFailed] = useState(false)
  /** How many comments to ask for. Those that someone saw before stay in sight. */
  const countRef = useRef(FIRST)
  /** How many times it started to load. Only the last one counts. */
  const loadsRef = useRef(0)
  const load = useCallback(async (): Promise<Answer> => {
    loadsRef.current += 1
    const current = loadsRef.current
    const askedAt = performance.now()
    const shown = lastLoaded.get(tracker)?.get(id)?.comments ?? []
    countRef.current = Math.max(countRef.current, shown.length)
    const loaded = await noThrow(async () => {
      const newest = await tracker.loadDetails(id, countRef.current)
      // A few new ones can push out the oldest that shows, which someone can be editing. After many,
      // its draft waits among the older ones.
      const from = shown.findIndex((one) => one.id === newest.comments[0]?.id)
      if (from <= 0) {
        return newest
      }
      countRef.current += from
      return tracker.loadDetails(id, countRef.current)
    })
    if (isNormalizedError(loaded)) {
      console.error(loaded.cause)
      setHasFailed(true)
      return 'failed'
    }
    if (current !== loadsRef.current) {
      return 'loaded'
    }
    const next = { ...loaded, askedAt, at: performance.now() }
    lastLoaded.set(tracker, (lastLoaded.get(tracker) ?? new Map<string, Loaded>()).set(id, next))
    // Another address loads an image again, so it only changes when it has to.
    setDetails((last) =>
      last && next.at - last.at < STILL_VALID && hasSameImages(last, next)
        ? { ...next, imageUrls: last.imageUrls, at: last.at }
        : next,
    )
    return 'loaded'
  }, [tracker, id])
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState !== 'hidden') {
        void load()
      }
    }
    look()
    const timer = setInterval(look, ONE_MINUTE)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [load])
  // Someone can go to the full page while a comment is on its way. Then that page has to load it.
  useEffect(() => {
    openDetails.add(load)
    return () => {
      openDetails.delete(load)
    }
  }, [load])
  const showOlder = async (): Promise<Answer> => {
    const before = countRef.current
    countRef.current += MORE
    const answer = await load()
    if (answer === 'failed') {
      countRef.current = before
    }
    return answer
  }
  return { details, hasFailed, showOlder }
}

/** Cancel takes no second question, so there is a way back. */
const sayLost = (run: Workspace['run'], text: string, bringBack: () => void): void => {
  const undo = async (): Promise<Outcome> => {
    bringBack()
    return run(noChange)
  }
  void run(noChange, { notice: { text, undo } })
}

/**
 * Whether a text that is not saved takes the focus when its screen opens. The page of a project is
 * about more than its texts, so there it waits for someone to go to it.
 */
const shouldFocus = (kind: Kind): boolean => kind === 'issue'
/** An issue can be above the page of its project, which has the same fields. */
const fieldOf = (kind: Kind, field: 'comment' | 'description' | 'edit'): string =>
  kind === 'issue' ? field : `project-${field}`

/** The page of a project has a lot more on it. An issue is about its texts, so there they show in full. */
const Shortened = ({
  kind,
  startsOpen,
  children,
}: {
  kind: Kind
  startsOpen: boolean
  children: ReactNode
}): ReactNode => (kind === 'project' ? <Fold startsOpen={startsOpen}>{children}</Fold> : children)

const Description = ({
  kind,
  of: { id, title, description },
  team,
  workspace,
  imageUrls,
  tagged,
  isReady,
  onPerson,
  onLeft,
}: {
  kind: Kind
  of: Project | Issue
  team: Team
  workspace: Workspace
  onPerson: OnPerson
  tagged: readonly string[]
  imageUrls: Record<string, string>
  /** Whether it is known where the images are. An editor does not look again. */
  isReady: boolean
  onLeft: () => void
}): ReactElement => {
  const { tracker, run } = workspace
  const draftKey = descriptionKey(id)
  const save = async (next: string, images?: readonly NewImage[]): Promise<void> =>
    kind === 'project'
      ? tracker.updateProject(id, { description: next }, images)
      : tracker.updateIssue(id, { description: next }, images)
  const [isEditing, setIsEditing] = useState(() => draftOf(draftKey) !== undefined)
  const [isFocused, setIsFocused] = useState(() => shouldFocus(kind))
  const edit = (): void => {
    setIsFocused(true)
    setIsEditing(true)
  }
  const close = (): void => {
    setIsEditing(false)
  }
  const isOpen = isEditing && (isReady || !hasImages(description))
  const ref = useFocusAfter<HTMLElement>(isOpen, '.issue-heading button, .add-text')
  return (
    <section ref={ref} className="texts">
      <div className="issue-heading">
        <h2>Description</h2>
        {!isOpen && description !== '' && (
          <button type="button" className="quiet" aria-label="Edit the description" onClick={edit}>
            Edit
          </button>
        )}
      </div>
      {isOpen ? (
        <TextEditor
          label="Description"
          name={fieldOf(kind, 'description')}
          draftKey={draftKey}
          text={description}
          team={team}
          workspace={workspace}
          imageUrls={imageUrls}
          tagged={tagged}
          action="Save"
          canBeEmpty
          isFocused={isFocused}
          onLeft={onLeft}
          onCancel={(lost) => {
            close()
            if (lost !== null) {
              sayLost(run, 'Discarded your change to the description.', () => {
                keepDraft(draftKey, lost, description)
                edit()
              })
            }
          }}
          onSave={async (next, images) => {
            const outcome = await run(async () => save(next, images), {
              notice: {
                text: `Changed the description of “${title}”.`,
                undo: async () => run(async () => save(description)),
              },
            })
            if (outcome === 'saved') {
              // Until then, a new image has no address here.
              await reload()
              close()
            }
            return outcome
          }}
        />
      ) : description === '' ? (
        <button type="button" className="add-text" onClick={edit}>
          Add a description
        </button>
      ) : (
        <Shortened kind={kind} startsOpen={isFocused}>
          <Formatted
            text={description}
            imageUrls={isReady ? imageUrls : null}
            tagged={tagged}
            onPerson={onPerson}
            onCheck={(index, isChecked) => {
              // It shows at once, and the next check starts from there.
              const next = withChecked(description, index, isChecked)
              void run(async () => save(next), { expected: { id, description: next } })
            }}
          />
        </Shortened>
      )}
    </section>
  )
}

const OneComment = ({
  kind,
  ownerId,
  comment: { id, author, authorHandle, isMine, canCheck, at, text: loadedText },
  askedAt,
  team,
  workspace,
  imageUrls,
  tagged,
  onPerson,
  onLeft,
}: {
  kind: Kind
  /** Of the project or the issue. */
  ownerId: string
  onPerson: OnPerson
  onLeft: () => void
  comment: Comment
  askedAt: number
  team: Team
  workspace: Workspace
  imageUrls: Record<string, string>
  tagged: readonly string[]
}): ReactElement => {
  const { today, tracker, run } = workspace
  const draftKey = editKey(ownerId, id)
  const text = useLatest(draftKey, { text: loadedText, askedAt })
  const [isEditing, setIsEditing] = useState(() => draftOf(draftKey) !== undefined)
  const [isFocused, setIsFocused] = useState(() => shouldFocus(kind))
  const edit = (): void => {
    setIsFocused(true)
    setIsEditing(true)
  }
  const close = (): void => {
    setIsEditing(false)
  }
  const save = async (next: string, notice?: Notice): Promise<Outcome> => {
    const finish = showChange(draftKey, next)
    const outcome = await run(async () => tracker.updateComment(ownerId, id, next), { notice })
    finish(outcome === 'saved')
    return outcome
  }
  const ref = useFocusAfter<HTMLLIElement>(isEditing, '.issue-heading .quiet')
  return (
    <li ref={ref} tabIndex={-1}>
      <Face name={author} handle={authorHandle} tracker={tracker} />
      <div className="issue-heading">
        <p>
          {authorHandle === null ? (
            <strong>{author}</strong>
          ) : (
            <button
              type="button"
              className="author"
              aria-haspopup="dialog"
              onClick={({ currentTarget }) => {
                onPerson(authorHandle, currentTarget)
              }}
            >
              <strong>{author}</strong>
            </button>
          )}{' '}
          <small>
            <time dateTime={at}>{formatMoment(at, today)}</time>
          </small>
        </p>
        {isMine && !isEditing && (
          <button type="button" className="quiet" aria-label="Edit your comment" onClick={edit}>
            Edit
          </button>
        )}
      </div>
      {isEditing ? (
        <TextEditor
          label="Your comment"
          name={fieldOf(kind, 'edit')}
          draftKey={draftKey}
          text={text}
          team={team}
          workspace={workspace}
          imageUrls={imageUrls}
          tagged={tagged}
          action="Save"
          canAddImages={false}
          isFocused={isFocused}
          onLeft={onLeft}
          onCancel={(lost) => {
            close()
            if (lost !== null) {
              sayLost(run, 'Discarded your change to the comment.', () => {
                keepDraft(draftKey, lost, text)
                edit()
              })
            }
          }}
          onSave={async (next) => {
            const outcome = await save(next, { text: 'Changed your comment.' })
            if (outcome === 'saved') {
              close()
              // It can have an image now that is somewhere else already.
              void reload()
            }
            return outcome
          }}
        />
      ) : (
        <Shortened kind={kind} startsOpen={isFocused}>
          <Formatted
            text={text}
            imageUrls={imageUrls}
            tagged={tagged}
            onPerson={onPerson}
            onCheck={
              canCheck
                ? (index, isChecked) => void save(withChecked(text, index, isChecked))
                : undefined
            }
          />
        </Shortened>
      )}
    </li>
  )
}

/** Asks for the comments from before the ones that show. */
const Older = ({
  count,
  onShow,
}: {
  count: number
  onShow: () => Promise<Answer>
}): ReactElement => {
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <button
      ref={ref}
      type="button"
      className="quiet older"
      aria-disabled={state === 'loading'}
      onClick={() => {
        if (state === 'loading') {
          return
        }
        setState('loading')
        const last = ref.current?.previousElementSibling?.lastElementChild
        void onShow().then((answer) => {
          if (answer === 'failed') {
            setState('failed')
            return
          }
          setState('idle')
          // Someone who reads with the keyboard goes on with the first one that is new.
          focusSoon(() => {
            const next = last?.nextElementSibling
            return next instanceof HTMLElement ? next : null
          })
        })
      }}
    >
      {
        {
          idle: `Show older comments (${count})`,
          loading: 'Loading…',
          failed: 'They could not be loaded. Try again',
        }[state]
      }
    </button>
  )
}

/** Something can show between the two. */
export const Texts = ({
  kind,
  of,
  team,
  workspace,
  children,
}: {
  kind: Kind
  of: Project | Issue
  team: Team
  workspace: Workspace
  children?: ReactNode
}): ReactElement => {
  const { tracker, run } = workspace
  const { id, title } = of
  const { details, hasFailed, showOlder } = useDetails(id, workspace)
  const imageUrls = details?.imageUrls ?? NO_IMAGES
  const tagged = details?.tagged ?? NOBODY_TAGGED
  const [person, setPerson] = useState<Shown | null>(null)
  const showPerson = (handle: string, source: HTMLElement): void => {
    // Without any work here, only the comments know their name.
    const comment = details?.comments.find(({ authorHandle }) => authorHandle === handle)
    setPerson({ handle, name: comment?.author ?? handle, source })
  }
  // Someone who wants more room, or comes back, writes on. Each round is an editor of its own.
  const [writing, setWriting] = useState(() => ({
    round: 0,
    isFocused: shouldFocus(kind) && draftOf(commentKey(id)) !== undefined,
  }))
  const writeAgain = (isFocused: boolean): void => {
    setWriting(({ round }) => ({ round: round + 1, isFocused }))
  }
  const commentsRef = useRef<HTMLElement>(null)

  const remind = (): void => {
    // From the dialog to the page, it is still the same issue.
    const route = parseRoute(globalThis.location.hash)
    if (route.view === kind && route.slug === slugFor(id)) {
      return
    }
    const what: { text: string; field: string } | null =
      draftOf(commentKey(id)) !== undefined
        ? { text: `Your comment on “${title}” is not sent yet.`, field: fieldOf(kind, 'comment') }
        : draftOf(descriptionKey(id)) !== undefined
          ? {
              text: `Your description of “${title}” is not saved yet.`,
              field: fieldOf(kind, 'description'),
            }
          : hasEdits(id)
            ? {
                text: `The change to your comment on “${title}” is not saved yet.`,
                field: fieldOf(kind, 'edit'),
              }
            : null
    if (what === null) {
      return
    }
    void run(noChange, {
      notice: {
        text: what.text,
        link: {
          text: `Open ${kind}`,
          href: kind === 'issue' ? issueHref(id) : projectHref(id),
          field: what.field,
        },
      },
    })
  }
  const remindRef = useRef(remind)
  useEffect(() => {
    remindRef.current = remind
  })
  const remindNow = (): void => {
    remindRef.current()
  }
  useEffect(
    () => () => {
      remindRef.current()
    },
    [],
  )
  return (
    <>
      {person && (
        <PersonCard
          shown={person}
          issueId={id}
          workspace={workspace}
          onClose={() => {
            setPerson(null)
          }}
        />
      )}
      <Description
        kind={kind}
        of={of}
        team={team}
        workspace={workspace}
        imageUrls={imageUrls}
        tagged={tagged}
        isReady={details !== null || hasFailed}
        onPerson={showPerson}
        onLeft={remindNow}
      />
      {children}
      <section ref={commentsRef} className="texts" tabIndex={-1}>
        <h2>Comments</h2>
        <TextEditor
          key={writing.round}
          label="Add a comment"
          name={fieldOf(kind, 'comment')}
          hint="Add a comment"
          draftKey={commentKey(id)}
          team={team}
          workspace={workspace}
          action="Comment"
          onLeft={remindNow}
          isFocused={writing.isFocused}
          isReused
          onCancel={(lost) => {
            // Its button is gone now.
            commentsRef.current?.focus({ preventScroll: true })
            writeAgain(false)
            if (lost !== null) {
              sayLost(run, 'Discarded your comment.', () => {
                const next = draftOf(commentKey(id))
                keepDraft(commentKey(id), next === undefined ? lost : `${lost}\n\n${next}`)
                writeAgain(true)
              })
            }
          }}
          onSave={async (text, images) => {
            const outcome = await run(async () => tracker.addComment(id, text, images))
            // It is still in the editor until it is below it.
            if (outcome === 'saved') {
              await reload()
            }
            return outcome
          }}
        />
        {/* The newest one comes first, because that is what most people come for. */}
        {details === null && (
          <p>{hasFailed ? 'The comments could not be loaded.' : 'Loading the comments…'}</p>
        )}
        {details && details.comments.length > 0 && (
          <ul className="comments">
            {details.comments.toReversed().map((comment) => (
              <OneComment
                key={comment.id}
                kind={kind}
                ownerId={id}
                onLeft={remindNow}
                onPerson={showPerson}
                comment={comment}
                askedAt={details.askedAt}
                team={team}
                workspace={workspace}
                imageUrls={imageUrls}
                tagged={tagged}
              />
            ))}
          </ul>
        )}
        {details && details.older > 0 && <Older count={details.older} onShow={showOlder} />}
      </section>
    </>
  )
}
