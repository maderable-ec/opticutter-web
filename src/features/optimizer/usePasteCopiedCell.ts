import { track } from 'src/shared/analytics'
import { useToastStore } from 'src/shared/store/toastStore'
import { pasteNotice } from './usePiecesEditor'
import type { PiecesEditor } from './usePiecesEditor'

// Pastes the cell copied with Ctrl+C onto `targets` (flat indices) and says what it left alone. One
// door for the three ways in: Ctrl+V in the grid, Ctrl+V anywhere on the page with rows checked (the
// focus is on <body> after a click on a checkbox, and Safari never focuses one), and «Pegar» in the
// selection bar.
export const usePasteCopiedCell = (editor: PiecesEditor) => {
  const addToast = useToastStore((s) => s.addToast)
  return (targets: Iterable<number>) => {
    const { copied } = editor
    const rows = [...targets]
    if (!copied || rows.length === 0) return
    const { skipped, noCanto } = editor.pasteCopied(rows)
    const notice = pasteNotice(copied.field, skipped, noCanto)
    if (notice) addToast(notice, 'warning')
    track('pieces_cells_pasted', { rows: rows.length })
  }
}
