// Slot mapping for the Traditional layout, shared by the PDF and DOCX renderers so they cannot
// differ. An entry prints as up to two rows, each with a bold left text and a flush-right text.
// "Organisation first": with three or more lines (role, company, location) row 1 is the second
// line and the details, row 2 the first line and the dates; with fewer lines the first line leads.
import type { Block } from './model.ts'

export type EntryBlock = Extract<Block, { kind: 'entry' }>

export interface TraditionalRow {
  left: string
  right: string
}

export function traditionalRows(entry: Pick<EntryBlock, 'primary' | 'secondary' | 'details' | 'dates'>): TraditionalRow[] {
  const { primary, secondary, details, dates } = entry
  let rows: TraditionalRow[]
  if (details) {
    rows = [
      { left: secondary, right: details },
      { left: primary, right: dates },
    ]
  } else if (secondary) {
    rows = [
      { left: primary, right: dates },
      { left: secondary, right: '' },
    ]
  } else {
    rows = [{ left: primary, right: dates }]
  }
  return rows.filter((row) => row.left !== '' || row.right !== '')
}
