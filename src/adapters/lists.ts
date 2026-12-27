export const replaceBy = <T>(items: readonly T[], matches: (item: T) => boolean, next: T): T[] =>
  items.some(matches) ? items.map((item) => (matches(item) ? next : item)) : [...items, next]

/** Changes the one item that matches. An unknown one is an error, as it would be in a tracker. */
export const changeOne = <T>(
  items: readonly T[],
  matches: (item: T) => boolean,
  fields: (item: T) => Partial<NoInfer<T>>,
): T[] => {
  if (!items.some(matches)) throw new Error('There is nothing with this id to change')
  return items.map((item) => (matches(item) ? { ...item, ...fields(item) } : item))
}
