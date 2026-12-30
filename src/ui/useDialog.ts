import { useState } from 'react'

/**
 * Which dialog is open, if any. Going to another place, with Back for example, closes it, or opens
 * the one that belongs there `atFirst`.
 */
export const useDialog = <What>(
  place: string,
  atFirst: What | null = null,
): readonly [What | null, (what: What | null) => void] => {
  const [open, setOpen] = useState({ what: atFirst, place })
  if (open.place !== place) {
    setOpen({ what: atFirst, place })
  }
  const setDialog = (what: What | null): void => {
    setOpen({ what, place })
  }
  return [open.place === place ? open.what : null, setDialog] as const
}
