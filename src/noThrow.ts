/**
 * Errors as values. What `catch` gives has no type, and nothing makes a caller write one. These
 * return the error instead, so whoever uses the result has to deal with it first. Lint refuses `try`
 * everywhere else.
 */

/** Anything that was thrown, with a type. `cause` is what it was. */
export class NormalizedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'NormalizedError'
  }
}

export const isNormalizedError = (value: unknown): value is NormalizedError =>
  value instanceof NormalizedError

/** One that is thrown again stays the same, so `cause` is always the first error. */
const normalize = (error: unknown): NormalizedError =>
  isNormalizedError(error) ? error : new NormalizedError(error)

/** What the action returns, or the error it threw. */
export const noThrowSync = <Result>(action: () => Result): Result | NormalizedError => {
  try {
    return action()
  } catch (error) {
    return normalize(error)
  }
}

/** What the action resolves to, or the error it threw or rejected with. It never rejects. */
export const noThrow = async <Result>(
  action: () => Promise<Result>,
): Promise<Result | NormalizedError> => {
  try {
    return await action()
  } catch (error) {
    return normalize(error)
  }
}
