/** Sorting by several things. */

type Compare<Item> = (one: Item, other: Item) => number

/** Compares by the first of these that tells two items apart. */
export const byFirstDifference =
  <Item>(...comparisons: readonly Compare<Item>[]): Compare<Item> =>
  (one, other) => {
    for (const compare of comparisons) {
      const difference = compare(one, other)
      if (difference !== 0) {
        return difference
      }
    }
    return 0
  }
