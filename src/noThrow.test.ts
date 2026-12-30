import { expect, it } from 'vitest'
import { isNormalizedError, noThrow, noThrowSync } from './noThrow.ts'

it('gives what the action returns', async () => {
  expect(noThrowSync(() => 3)).toBe(3)
  expect(await noThrow(async () => 'done')).toBe('done')
})

it('gives an error with what was thrown', async () => {
  const cause = new TypeError('No such project')
  const fail = (): never => {
    throw cause
  }
  const answers = [noThrowSync(fail), await noThrow(async () => fail())]
  for (const answer of answers) {
    expect(isNormalizedError(answer)).toBe(true)
    expect(answer).toMatchObject({ message: 'No such project', cause })
  }
})

it('keeps the first error when one is thrown again', async () => {
  const cause = new Error('No such project')
  const first = noThrowSync(() => {
    throw cause
  })
  const again = await noThrow(async () => {
    if (isNormalizedError(first)) {
      throw first
    }
    return first
  })
  expect(again).toBe(first)
  expect(again).toHaveProperty('cause', cause)
})
