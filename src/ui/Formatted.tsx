import type { Node as EditorNode } from '@tiptap/pm/model'
import { domOutputSpecToReactElement } from '@tiptap/static-renderer/pm/react'
import { Fragment, type ReactElement, type ReactNode, useMemo, useRef } from 'react'
import { ADDRESS, canTag, documentOf, hasImages, imageFieldsOf, TAG, ZOOM } from './formatting.ts'

/** Where the images are, or `null` while that is not known yet. */
type Urls = Record<string, string> | null
const NO_IMAGES: Urls = {}

const Picture = ({ node, urls }: { node: EditorNode; urls: Urls }): ReactElement => {
  // A private one would look broken for a moment.
  if (urls === null) {
    return <span className="image-wait" />
  }
  const { src, alt, title, width, height } = imageFieldsOf(node)
  const url = urls[src] ?? src
  const image = (
    <img
      src={url}
      {...{ [ADDRESS]: src }}
      alt={alt ?? ''}
      title={title ?? undefined}
      width={width ?? undefined}
      height={height ?? undefined}
    />
  )
  // It is often too wide to read here. Some already are a link to something else.
  const isLink = node.marks.some(({ type }) => type.name === 'link')
  return isLink || !/^(?:https?|blob):/u.test(url) ? (
    image
  ) : (
    <a
      href={url}
      {...{ [ZOOM]: '' }}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open the image ${alt ?? ''}`}
    >
      {image}
    </a>
  )
}

/** What someone clicked to see who this is. */
export type OnPerson = (handle: string, source: HTMLElement) => void

/** Makes those stand out who are tagged. */
const withTags = (text: string, tagged: readonly string[], onPerson: OnPerson): ReactNode => {
  const tags = [...text.matchAll(TAG)].filter(([tag]) => tagged.includes(tag.slice(1)))
  if (tags.length === 0) {
    return text
  }
  const ends = [0, ...tags.map(({ 0: tag, index }) => index + tag.length)]
  return [
    ...tags.map(({ 0: tag, index }, place) => (
      <Fragment key={index}>
        {text.slice(ends[place], index)}
        <button
          type="button"
          className="tag"
          aria-haspopup="dialog"
          onClick={({ currentTarget }) => {
            onPerson(tag.slice(1), currentTarget)
          }}
        >
          {tag}
        </button>
      </Fragment>
    )),
    text.slice(ends.at(-1)),
  ]
}

/** A text as people read it. It only has what the editor knows, so nothing in it can run. */
export const Formatted = ({
  text,
  imageUrls,
  tagged,
  onPerson,
  onCheck,
}: {
  text: string
  imageUrls: Urls
  /** Who the tracker says is tagged, as after the `@`. */
  tagged: readonly string[]
  onPerson: OnPerson
  /** Someone clicked an item of a checklist. The items count from 0. */
  onCheck?: ((index: number, isChecked: boolean) => void) | undefined
}): ReactElement => {
  const ref = useRef<HTMLDivElement>(null)
  const whole = useMemo(() => documentOf(text), [text])
  const urls = hasImages(text) ? imageUrls : NO_IMAGES

  // Only elements, and no components made here: what stays the same stays on the page. If not, a
  // check in a long list would make it jump.
  const draw = (node: EditorNode, key: number): ReactNode => {
    if (node.type.name === 'taskItem') {
      return (
        <li key={key} data-type="taskItem" data-checked={node.attrs.checked === true}>
          <label>
            <input
              type="checkbox"
              checked={node.attrs.checked === true}
              disabled={!onCheck}
              onChange={({ target }) => {
                const boxes = [...(ref.current?.querySelectorAll('input') ?? [])]
                onCheck?.(boxes.indexOf(target), target.checked)
              }}
            />
            <span className="unseen">{node.firstChild?.textContent}</span>
          </label>
          <div>{node.children.map((child, index): ReactNode => draw(child, index))}</div>
        </li>
      )
    }
    const { toDOM, code } = node.type.spec
    // A block of code only has text.
    const children =
      code === true
        ? node.textContent
        : node.children.map((child, index): ReactNode => draw(child, index))
    const inside = toDOM && domOutputSpecToReactElement(toDOM(node))(children)
    const words =
      node.text !== undefined && canTag(node, node.marks)
        ? withTags(node.text, tagged, onPerson)
        : node.text
    const plain =
      node.type.name === 'image' ? <Picture node={node} urls={urls} /> : (words ?? inside)
    const formatted = node.marks.reduceRight<ReactNode>((content, mark): ReactNode => {
      const wrap = mark.type.spec.toDOM?.(mark, true)
      return wrap ? domOutputSpecToReactElement(wrap)(content) : content
    }, plain)
    return <Fragment key={key}>{formatted}</Fragment>
  }
  return (
    <div ref={ref} className="formatted">
      {whole.children.map((child, index): ReactNode => draw(child, index))}
    </div>
  )
}
