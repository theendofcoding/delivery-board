export const replaceBy = <T>(items: readonly T[], isMatch: (item: T) => boolean, next: T): T[] =>
  items.some((item) => isMatch(item))
    ? items.map((item) => (isMatch(item) ? next : item))
    : [...items, next]

/** Changes the one item that matches. An unknown one is an error, as it would be in a tracker. */
export const changeOne = <T>(
  items: readonly T[],
  isMatch: (item: T) => boolean,
  fields: (item: T) => Partial<NoInfer<T>>,
): T[] => {
  if (items.every((item) => !isMatch(item))) {
    throw new Error('There is nothing with this id to change')
  }
  return items.map((item) => (isMatch(item) ? { ...item, ...fields(item) } : item))
}
