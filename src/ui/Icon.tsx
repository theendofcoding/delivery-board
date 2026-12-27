/** Lines on a square of 24. The text next to it, or the label of its button, says what it means. */
export const Icon = ({ lines }: { lines: string }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={lines} />
  </svg>
)
