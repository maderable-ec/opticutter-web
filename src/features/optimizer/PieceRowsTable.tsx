import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ClipboardEvent, KeyboardEvent } from 'react'
import {
  CButton,
  CDropdown,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
  CFormCheck,
  CFormInput,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import type { EdgeBandingProduct } from 'src/features/products/types'
import type { RequirementForm } from './optimizerForm'
import { isRequirementEmpty, needsBandingProduct } from './optimizerForm'
import { bandingLookup, withBandingProduct } from './pieceFields'
import type { ModalContainer } from './types'
import EdgeBandingPickerModal from './EdgeBandingPickerModal'
import EdgesAssistant from './EdgesAssistant'
import EdgesCell, { EDGE_COLS } from './EdgesCell'
import FillMenu from './FillMenu'
import WorkAssistant from './WorkAssistant'
import WorkCell from './WorkCell'
import { WORK_FIELDS, knownWorks } from './pieceWork'
import { useServiceCatalog } from 'src/features/services/useServices'
import type { AdditionalService } from 'src/features/services/types'
import { useToastStore } from 'src/shared/store/toastStore'
import { COPYABLE_FIELDS, skippedFillMessage } from './usePiecesEditor'
import { usePasteCopiedCell } from './usePasteCopiedCell'
import { track } from 'src/shared/analytics'
import type {
  FillScope,
  FillableField,
  PasteableField,
  PiecesEditor,
  SortDir,
  SortField,
} from './usePiecesEditor'
import { cutHint } from 'src/shared/utils/hardEdges'
import { assemblyCutHint } from 'src/shared/utils/assembly'
import { assemblyRowCuts, assemblyRowIssues } from './assemblyRows'
import { useCutRules } from './useOptimizer'
import { parsePieces } from './piecesCsv'
import { rowsToRequirements } from './piecesImport'

interface PieceRowsTableProps {
  materialUid: string
  rows: RequirementForm[]
  // Flat index of this group's first row within editor.requirements (local + startIndex = flat).
  startIndex: number
  materialValid: boolean
  editor: PiecesEditor
  // Global edge-banding catalog (fallback for manual selection / non-catalog materials).
  edgeBandings: EdgeBandingProduct[]
  // Tapacantos coordinated with this group's board (same family + width); empty ⇒ use the global list.
  boardEdgeBandings: EdgeBandingProduct[]
  // Board thickness (catalog materials only), used to pre-filter the full-catalog picker to the
  // banding width that physically covers this board.
  boardThickness?: number
  // Fullscreen portal target for the tapacanto dropdown menu and the picker modal, both of which
  // portal out of this table; omitted where there is no fullscreen host.
  container?: ModalContainer
  // Flat indices that match the current search, and the one currently revealed. The table only
  // paints them: the list is never filtered or reordered, because every index here is positional.
  matches?: Set<number>
  activeMatch?: number | null
}

// A control where the keyboard edits text: Ctrl+C / Ctrl+V there are the browser's (copy what is
// selected, paste the clipboard's text), except in the cases `handleClipboardKeys` names.
const TEXT_INPUT_TYPES = new Set(['text', 'number', 'search', ''])
const isTextEntry = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type))
// Whether a text box has characters selected. Only asked of `type="text"`: Chrome throws when
// `selectionStart` is read from a number input (see the Gotchas).
const hasTextSelection = (el: HTMLInputElement | HTMLTextAreaElement): boolean =>
  el.type !== 'number' && el.selectionStart !== el.selectionEnd

// The cell (column, row) an event happened in: the copyable columns' cells carry
// `data-copy-field`, every row carries its flat index.
const cellOf = (el: EventTarget | null): { field?: FillableField; flat?: number } => {
  if (!(el instanceof HTMLElement)) return {}
  const field = el.closest<HTMLElement>('[data-copy-field]')?.dataset.copyField as
    | FillableField
    | undefined
  const flatAttr = el.closest<HTMLElement>('[data-piece-flat]')?.dataset.pieceFlat
  return { field, flat: flatAttr == null ? undefined : Number(flatAttr) }
}

// Fields that accept a pasted column of values to create rows.
const PASTEABLE_FIELDS = new Set<string>(['height', 'width', 'quantity', 'label', 'work'])

// data-col → field mapping. Cols 4-7 share the «Cantos» cell (`EDGE_COLS`) and 8 is «Taller»: one
// `<td>` each, but a column still for the arrows, the drag handle and the copied cell.
const COL_FIELDS: FillableField[] = [
  'height', // col 0
  'width', // col 1
  'quantity', // col 2
  'label', // col 3
  'edgeBandingSides', // col 4 — banding sides (Canto)
  'edgeBandingBandType', // col 5 — banding type (Tipo: suave/duro)
  'edgeBandingProductId', // col 6 — banding product (Tapacanto)
  'specialEdges', // col 7 — Cantos especiales
  'work', // col 8 — the workshop codes
]
const WORK_COL = 8
const NO_SERVICES: AdditionalService[] = []

// The two composite columns, as their header's fill menu names what they hold.
const EDGE_FILLS: { field: FillableField; label: string }[] = [
  { field: 'edgeBanding', label: 'Canto, tipo y tapacanto' },
  { field: 'edgeBandingSides', label: 'Solo los lados del Canto' },
  { field: 'edgeBandingBandType', label: 'Tipo (suave/duro)' },
  { field: 'edgeBandingProductId', label: 'Solo el tapacanto' },
  { field: 'specialEdges', label: 'Cantos especiales' },
  { field: 'hardEdgeCut', label: '✂ CD (descuento de canto duro)' },
]
const WORK_FILLS: { field: FillableField; label: string }[] = [
  { field: 'work', label: 'Todo' },
  { field: 'pieceWork', label: 'Los trabajos, sin el ensamble' },
  { field: 'assemblyCode', label: 'Solo el ensamble' },
]

// Floors of Largo and Ancho (at most 4 digits, «2440», with the small input's padding and the number
// spinner) and of Etiqueta, which 1 row in 40 has. They grow with the screen; what they add up to is
// what fits a 1280 laptop with Windows' scroll bars.
const DIM_COL_W = 66
const LABEL_COL_W = 80

// Tapacanto (product, col 6) is a SearchableSelect outside the grid, so keyboard nav steps from Tipo
// straight over it to the cantos especiales button. The arrows walk this list, not raw column numbers.
const NAV_COLS = COL_FIELDS.map((_, col) => col).filter(
  (col) => col !== EDGE_COLS.edgeBandingProductId,
)
const LAST_COL = NAV_COLS[NAV_COLS.length - 1] ?? 0
// Free-text cells: the horizontal arrows move the caret until it reaches the edge of the text.
const TEXT_COLS = new Set([3, WORK_COL])
const stepCol = (col: number, delta: 1 | -1): number =>
  NAV_COLS[NAV_COLS.indexOf(col) + delta] ?? col
// Checkbox, #, Largo, Ancho, Cant., Etiqueta, Rotar, Cantos, Taller and the row's menu: what the
// empty-group row spans.
const COLUMN_COUNT = 10
// Cols whose control owns Enter and the vertical arrows itself: only the Canto notation, a native
// select.
const SELECT_COLS = new Set<number>([EDGE_COLS.edgeBandingSides])

// Fill handle shown in the bottom-right corner of the active cell.
const handleStyle: CSSProperties = {
  position: 'absolute',
  right: 1,
  bottom: 1,
  width: 9,
  height: 9,
  background: 'var(--cui-primary)',
  border: '1px solid var(--cui-white, #fff)',
  borderRadius: 1,
  cursor: 'ns-resize',
  touchAction: 'none',
  zIndex: 3,
}

// Sticky column header. It sticks to the pieces PANE (the one scroll box the whole editor shares),
// parked directly under the material's own sticky header — which is why that header has a fixed
// height: this offset is a constant, with nothing to measure at runtime.
const thStyle: CSSProperties = {
  position: 'sticky',
  top: 'var(--pieces-group-header-h)',
  background: 'var(--cui-body-bg)',
  zIndex: 2,
}

// Grip in the "#" column: grab it to drag-reorder the row within its material.
const rowHandleStyle: CSSProperties = {
  cursor: 'grab',
  touchAction: 'none',
  color: 'var(--cui-secondary-color)',
  display: 'inline-flex',
  alignItems: 'center',
}

const PieceRowsTable = ({
  materialUid,
  rows,
  startIndex,
  materialValid,
  editor,
  edgeBandings,
  boardEdgeBandings,
  boardThickness,
  container,
  matches,
  activeMatch,
}: PieceRowsTableProps) => {
  const {
    selected,
    focusRow,
    clearFocus,
    addTo,
    remove,
    removeSelected,
    duplicate,
    addLayer,
    update,
    fillDownGroup,
    fillRange,
    moveRow,
    sortGroup,
    toggleSelect,
    selectMany,
    pasteIntoField,
    pasteIntoRows,
    pasteRows,
    copied,
    copyCell,
    clearCopied,
  } = editor
  const pasteCopiedCell = usePasteCopiedCell(editor)

  // Lookup for every edge banding we might reference (coordinated + global fallback): used to
  // derive a piece's displayed band type from its assigned tapacanto product.
  const byId = useMemo(
    () => bandingLookup(boardEdgeBandings, edgeBandings),
    [boardEdgeBandings, edgeBandings],
  )
  // The size the saw cuts each row at, over EVERY row (by flat index): a layer of an assembly takes
  // its assembly's hard-tape discount, and its other layers may sit in another material's table.
  const cutRules = useCutRules()
  const services = useServiceCatalog() ?? NO_SERVICES
  const cuts = useMemo(
    () => assemblyRowCuts(editor.requirements, byId, cutRules),
    [editor.requirements, byId, cutRules],
  )
  // What is wrong with each row's assembly, by flat index: shown on its «Taller» cell.
  const assemblyProblems = useMemo(() => {
    const byRow = new Map<number, string[]>()
    for (const issue of assemblyRowIssues(editor.requirements)) {
      for (const row of issue.rows) byRow.set(row, [...(byRow.get(row) ?? []), issue.message])
    }
    return byRow
  }, [editor.requirements])

  // The codes every «Taller» box offers while one is typed.
  const known = useMemo(
    () => knownWorks(editor.requirements, services),
    [editor.requirements, services],
  )

  const containerRef = useRef<HTMLDivElement>(null)
  // Cell showing the fill handle (follows focus, like Excel's "active cell"). Local row index.
  const [activeCell, setActiveCell] = useState<{ row: number; col: number } | null>(null)
  // Active fill drag. `targetRow` is the local row under the pointer (clamped to this group).
  const [drag, setDrag] = useState<{ srcRow: number; col: number; targetRow: number } | null>(null)
  // Active row-reorder drag (from the "#" grip). Separate from the fill drag above.
  const [rowDrag, setRowDrag] = useState<{ srcRow: number; targetRow: number } | null>(null)
  const [sort, setSort] = useState<{ field: SortField; dir: SortDir } | null>(null)
  // Local row whose full-catalog tapacanto picker is open (one shared modal instance).
  const [pickerRow, setPickerRow] = useState<number | null>(null)
  // Local row an assistant is open on, with what was typed on the cell to open it (one instance of
  // each, like the picker).
  const [assist, setAssist] = useState<{
    kind: 'edges' | 'work'
    row: number
    text?: string
  } | null>(null)

  const flatOf = (local: number) => startIndex + local

  // A fill leaves alone a row whose Canto and special edges would share a side, and says so.
  const addToast = useToastStore((s) => s.addToast)
  const reportSkipped = (field: FillableField, skipped: number) => {
    const message = skippedFillMessage(field, skipped)
    if (message) addToast(message, 'warning')
  }

  // A piece's banding written from its cell, the assistant or the picker: only what changed.
  const writeEdges = (flat: number, next: RequirementForm) => {
    const current = editor.requirements[flat]
    for (const field of ['edgeBanding', 'specialEdges', 'hardEdgeCut'] as const) {
      if (next[field] !== current?.[field]) update(flat, field, next[field])
    }
  }
  // The same for its works, from the cell or the assistant.
  const writeWork = (flat: number, next: RequirementForm) => {
    const current = editor.requirements[flat]
    for (const field of WORK_FIELDS) {
      if ((next[field] ?? '') !== (current?.[field] ?? '')) update(flat, field, next[field])
    }
  }
  // Applies a tape picked from the whole catalogue, keeping the band type in step with it.
  const setBandingProduct = (flat: number, req: RequirementForm, productId: string) =>
    update(flat, 'edgeBanding', withBandingProduct(req.edgeBanding, productId, byId))

  const pickerReq = pickerRow == null ? undefined : rows[pickerRow]
  const assistReq = assist ? rows[assist.row] : undefined
  const pieceName = (req: RequirementForm, local: number) =>
    req.label.trim() || `Pieza ${flatOf(local) + 1}`
  // Closing an assistant puts the caret back on the cell it was opened from.
  const closeAssist = () => {
    if (assist) {
      const { row, kind } = assist
      requestAnimationFrame(() =>
        focusCell(row, kind === 'edges' ? EDGE_COLS.specialEdges : WORK_COL),
      )
    }
    setAssist(null)
  }

  // The tapacantos already chosen anywhere in this despiece. Offered in every row's list beside the
  // board's coordinated ones, so a tape picked from the whole catalogue once (a contrast, a design
  // the board does not coordinate) is one click away on the next row instead of a catalogue search.
  const inUseBandings = useMemo(
    () => [
      ...new Set(
        editor.requirements.map((r) => String(r.edgeBanding.productId ?? '')).filter(Boolean),
      ),
    ],
    [editor.requirements],
  )

  // Ctrl+C on a structured cell (Canto, Tipo, Tapacanto, cantos especiales, Taller) copies it, and
  // Ctrl+V pastes it onto the checked rows — of any material — or onto the row the caret is in. The
  // text columns keep the browser's copy and paste; so does the Taller box while it has text
  // selected, and it takes a paste only of its own column, while empty. Esc lets go of the copied cell.
  const handleClipboardKeys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      if (copied) clearCopied()
      return
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
    const key = e.key.toLowerCase()
    if (key !== 'c' && key !== 'v') return
    const target = e.target
    const { field, flat } = cellOf(target)
    const editingText = isTextEntry(target)

    if (key === 'c') {
      if (!field || flat == null) return
      if (editingText && hasTextSelection(target)) return
      e.preventDefault()
      copyCell(flat, field)
      addToast(
        `${COPYABLE_FIELDS[field] ?? 'Celda'} copiado: marca las filas y pulsa Ctrl+V, o «Pegar» abajo.`,
        'info',
      )
      return
    }

    if (!copied) return
    if (editingText && !(field === copied.field && target.value === '')) return
    const targets = selected.size > 0 ? [...selected] : flat != null ? [flat] : []
    if (targets.length === 0) return
    // Marked handled, so the page's window-level Ctrl+V does not paste a second time.
    e.preventDefault()
    pasteCopiedCell(targets)
  }

  // The outline of the copied cell: dashed, like Excel's marching ants.
  const copiedStyle = (field: FillableField, flat: number): CSSProperties =>
    copied && copied.field === field && editor.requirements[flat] === copied.src
      ? { outline: '2px dashed var(--cui-primary)', outlineOffset: -3 }
      : {}

  // Programmatically focus a cell by local position (data-row / data-col).
  const focusCell = useCallback((row: number, col: number) => {
    const el = containerRef.current?.querySelector<HTMLElement>(
      `[data-row="${row}"][data-col="${col}"]`,
    )
    el?.focus()
    if (el instanceof HTMLInputElement) el.select()
  }, [])

  // After adding a row in THIS group, focus its first dimension input.
  useEffect(() => {
    if (focusRow == null) return
    if (focusRow < startIndex || focusRow >= startIndex + rows.length) return
    focusCell(focusRow - startIndex, 0)
    clearFocus()
  }, [focusRow, startIndex, rows.length, focusCell, clearFocus])

  const groupIndices = rows.map((_, l) => flatOf(l))
  const selInGroup = groupIndices.filter((i) => selected.has(i))
  const allSelected = rows.length > 0 && selInGroup.length === rows.length
  const fillScope: FillScope = selInGroup.length > 0 ? 'selected' : 'all'

  const handleSort = (field: SortField) => {
    const dir: SortDir = sort?.field === field && sort.dir === 'asc' ? 'desc' : 'asc'
    setSort({ field, dir })
    sortGroup(materialUid, field, dir)
  }

  // Supr deletes the row the caret is in, from any cell — no need to reach for the checkbox or the
  // trash icon first. Bound on the row so it also covers the selects and the Rotar checkbox, which
  // have no key handler of their own.
  //
  // The cost is that Supr no longer deletes characters forward inside these cells; Retroceso still
  // does, and it stays the text-editing key (the window-level shortcut ignores it while typing).
  // With rows checked, Supr deletes the whole selection instead, matching the "Eliminar (n)" button.
  const handleRowKeyDown = (e: KeyboardEvent<HTMLElement>, local: number) => {
    if (e.key !== 'Delete') return
    // React bubbles events out of the row's portalled menus: Supr in the tape's search box is text.
    if (!e.currentTarget.contains(e.target as Node)) return
    e.preventDefault()
    // Stops the event reaching the window-level shortcut in MaterialGroups, which would otherwise
    // delete the selection a second time.
    e.stopPropagation()
    const col = Number((e.target as HTMLElement).dataset?.col)
    if (selected.size > 0) removeSelected()
    else remove(flatOf(local))
    // Keep the caret in the grid: the row below slides into this position, so re-focus the same
    // column there (or the new last row when the deleted one was at the bottom).
    if (!Number.isNaN(col)) {
      const target = Math.max(0, Math.min(local, rows.length - 2))
      requestAnimationFrame(() => focusCell(target, col))
    }
  }

  // Keyboard navigation within this group's grid.
  const handleKeyDown = (e: KeyboardEvent<HTMLElement>, row: number, col: number) => {
    switch (e.key) {
      case 'Enter':
        if (SELECT_COLS.has(col)) return // selects use Enter to open/close
        e.preventDefault()
        if (row === rows.length - 1) addTo(materialUid)
        else focusCell(row + 1, col)
        break

      case 'ArrowDown':
        if (SELECT_COLS.has(col)) return
        e.preventDefault()
        focusCell(row + 1, col)
        break

      case 'ArrowUp':
        if (SELECT_COLS.has(col)) return
        e.preventDefault()
        if (row > 0) focusCell(row - 1, col)
        break

      case 'ArrowRight': {
        // Inside text the caret moves first; the last column is a text cell now, so this has to
        // run before the wrap to the next row.
        if (TEXT_COLS.has(col)) {
          const inp = e.currentTarget as HTMLInputElement
          if (inp.selectionStart !== inp.value.length) return
        }
        e.preventDefault()
        if (col === LAST_COL) {
          if (row < rows.length - 1) focusCell(row + 1, 0)
          break
        }
        focusCell(row, stepCol(col, 1))
        break
      }

      case 'ArrowLeft': {
        if (TEXT_COLS.has(col)) {
          const inp = e.currentTarget as HTMLInputElement
          if (inp.selectionStart !== 0) return
        }
        if (col === 0) {
          e.preventDefault()
          if (row > 0) focusCell(row - 1, LAST_COL)
          break
        }
        e.preventDefault()
        focusCell(row, stepCol(col, -1))
        break
      }
    }
  }

  // Table paste: overwrites from the active row and creates new rows within this group as needed.
  const handlePaste = useCallback(
    (e: ClipboardEvent) => {
      const text = e.clipboardData.getData('text')
      if (!text) return
      const lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      const active = document.activeElement as HTMLElement | null
      if (lines.length <= 1) {
        // One value pasted into a cell of a CHECKED row lands in that column of every checked row
        // (any material): the selection is how a value reaches rows that are not next to each other.
        const field = active?.dataset.field as PasteableField | undefined
        const flat = cellOf(active).flat
        if (
          lines.length === 1 &&
          selected.size > 1 &&
          field &&
          PASTEABLE_FIELDS.has(field) &&
          flat != null &&
          selected.has(flat)
        ) {
          e.preventDefault()
          pasteIntoRows(field, lines[0] ?? '', selected)
          track('pieces_cells_pasted', { rows: selected.size })
        }
        return
      }

      const rawRow = Number(active?.dataset.row)
      const startFlat = flatOf(isNaN(rawRow) ? 0 : rawRow)

      if (text.includes('\t')) {
        e.preventDefault()
        // The material column of the pasted text is ignored on purpose: a paste inside a group
        // always belongs to that group. Only the import modal may create groups.
        const { rows: parsed } = parsePieces(text)
        if (parsed.length)
          pasteRows(startFlat, rowsToRequirements(parsed, materialUid), materialUid)
        return
      }

      if (!(active instanceof HTMLInputElement)) return
      const field = active.dataset.field as PasteableField | undefined
      if (!field || !PASTEABLE_FIELDS.has(field) || isNaN(rawRow)) return
      e.preventDefault()
      pasteIntoField(startFlat, field, lines)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pasteRows, pasteIntoField, pasteIntoRows, selected, startIndex, materialUid],
  )

  // Local row under the pointer's Y coordinate (clamped to this group's rows).
  const rowFromY = (y: number): number => {
    const trs = containerRef.current?.querySelectorAll('tbody tr')
    if (!trs || trs.length === 0) return 0
    for (let idx = 0; idx < trs.length; idx++) {
      const tr = trs[idx]
      if (tr && y < tr.getBoundingClientRect().bottom) return idx
    }
    return trs.length - 1
  }

  const inFillRange = (col: number, row: number): boolean => {
    if (!drag || drag.col !== col) return false
    return (
      row >= Math.min(drag.srcRow, drag.targetRow) && row <= Math.max(drag.srcRow, drag.targetRow)
    )
  }

  const cellStyle = (col: number, row: number, minWidth?: number): CSSProperties => ({
    minWidth,
    position: 'relative',
    ...(inFillRange(col, row) ? { boxShadow: 'inset 0 0 0 2px var(--cui-primary)' } : {}),
  })

  const renderHandle = (row: number, col: number) => {
    if (!activeCell || activeCell.row !== row || activeCell.col !== col) return null
    return (
      <span
        title="Arrastrar para clonar"
        style={handleStyle}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag({ srcRow: row, col, targetRow: row })
        }}
        onPointerMove={(e) => {
          const target = rowFromY(e.clientY)
          setDrag((d) => (!d || d.targetRow === target ? d : { ...d, targetRow: target }))
        }}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId)
          const field = drag && COL_FIELDS[drag.col]
          if (drag && field) {
            reportSkipped(field, fillRange(flatOf(drag.srcRow), flatOf(drag.targetRow), field))
          }
          setDrag(null)
        }}
        onPointerCancel={() => setDrag(null)}
      />
    )
  }

  // Grip in the "#" column: drag it to reorder the row within its material (moveRow clamps to the
  // group). Same Pointer-Events pattern as the fill handle, but a distinct drag state.
  const renderRowHandle = (local: number) => (
    <span
      title="Arrastrar para reordenar"
      style={rowHandleStyle}
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        setRowDrag({ srcRow: local, targetRow: local })
      }}
      onPointerMove={(e) => {
        const target = rowFromY(e.clientY)
        setRowDrag((d) => (!d || d.targetRow === target ? d : { ...d, targetRow: target }))
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId)
        if (rowDrag && rowDrag.srcRow !== rowDrag.targetRow) {
          moveRow(flatOf(rowDrag.srcRow), flatOf(rowDrag.targetRow))
        }
        setRowDrag(null)
      }}
      onPointerCancel={() => setRowDrag(null)}
    >
      <Icon name="dragHandle" size="sm" />
    </span>
  )

  const fill = (field: FillableField) =>
    reportSkipped(field, fillDownGroup(materialUid, field, fillScope))

  // "Fill down" button in a column header.
  const renderFill = (field: FillableField, title: string) => (
    <CButton
      size="sm"
      variant="ghost"
      color="secondary"
      type="button"
      className="p-1"
      title={`${title} (aplicar a ${fillScope === 'selected' ? 'seleccionadas' : 'todas'})`}
      onClick={() => fill(field)}
    >
      <Icon name="fillDown" size="sm" />
    </CButton>
  )

  // Sortable header label: click toggles asc/desc for this group.
  const sortIcon = (field: SortField) =>
    sort?.field === field ? (
      <Icon name={sort.dir === 'asc' ? 'sortAsc' : 'sortDesc'} size="sm" className="ms-1" />
    ) : null

  // `hint` carries what the label no longer says out loud — the unit on the measurement columns,
  // which was dropped so the header and its fill-down button fit on one line.
  const renderSort = (field: SortField, label: string, hint = 'Ordenar') => (
    <span
      role="button"
      title={hint}
      style={{ cursor: 'pointer', userSelect: 'none' }}
      onClick={() => handleSort(field)}
    >
      {label}
      {sortIcon(field)}
    </span>
  )

  // The wrapper has no overflow of its own: the whole editor scrolls in one pane (see
  // `.pieces-pane`), so the wheel does the same thing everywhere and one `scrollIntoView` reaches
  // any row without having to drive a second, nested scroll box.
  //
  // The dialogs sit beside it, not inside: React bubbles their keys and pastes to wherever they are
  // rendered, and a Ctrl+V in one of them is not a paste onto the grid.
  return (
    <>
      <div ref={containerRef} onPaste={handlePaste} onKeyDown={handleClipboardKeys}>
        <CTable small bordered className="mb-0 pieces-table">
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell className="text-center" style={{ ...thStyle, width: 36 }}>
                <CFormCheck
                  checked={allSelected}
                  onChange={(e) => selectMany(groupIndices, e.target.checked)}
                  title="Seleccionar todo el grupo"
                  aria-label="Seleccionar todo el grupo"
                />
              </CTableHeaderCell>
              <CTableHeaderCell className="text-center" style={{ ...thStyle, width: 48 }}>
                #
              </CTableHeaderCell>
              <CTableHeaderCell style={thStyle}>
                {renderSort('height', 'Largo', 'Ordenar por largo · medida final de la pieza (mm)')}
                {renderFill('height', 'Igualar largo')}
              </CTableHeaderCell>
              <CTableHeaderCell style={thStyle}>
                {renderSort('width', 'Ancho', 'Ordenar por ancho · medida final de la pieza (mm)')}
                {renderFill('width', 'Igualar ancho')}
              </CTableHeaderCell>
              <CTableHeaderCell style={thStyle}>
                {renderSort('quantity', 'Cant.')}
                {renderFill('quantity', 'Igualar cantidad')}
              </CTableHeaderCell>
              <CTableHeaderCell style={thStyle}>
                {renderSort('label', 'Etiqueta')}
                {renderFill('label', 'Igualar etiqueta')}
              </CTableHeaderCell>
              <CTableHeaderCell
                className="text-center"
                style={thStyle}
                title="Rotar: la pieza puede girarse al acomodarla en el tablero"
              >
                <Icon name="rotatePiece" size="sm" label="Rotar" />
                {renderFill('canRotate', 'Igualar rotación')}
              </CTableHeaderCell>
              <CTableHeaderCell
                style={thStyle}
                title="Lados, tipo y tapacanto del Canto. Con «+», otro tapacanto en un lado libre (canto especial) y el ✂ CD de la pieza."
              >
                Cantos
                <FillMenu
                  column="Cantos"
                  items={EDGE_FILLS}
                  scope={fillScope}
                  container={container}
                  onFill={fill}
                />
              </CTableHeaderCell>
              <CTableHeaderCell
                style={thStyle}
                title="Trabajos del taller, con su código: 2P (L), RAN 3MM, E1, DIV 2/50 (en blanco = no lleva)"
              >
                Taller
                <FillMenu
                  column="Taller"
                  items={WORK_FILLS}
                  scope={fillScope}
                  container={container}
                  onFill={fill}
                />
              </CTableHeaderCell>
              <CTableHeaderCell style={thStyle}>
                <span className="visually-hidden">Acciones</span>
              </CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {rows.map((req, local) => {
              const i = flatOf(local)
              const rowValid = materialValid && Number(req.height) > 0 && Number(req.width) > 0
              // Edge banding sides defined but no tapacanto picked: valid to optimize, invalid to quote.
              const bandingMissing = needsBandingProduct(req)
              const isError = bandingMissing || (!rowValid && !isRequirementEmpty(req))
              // The seller types the final size; a hard tape cuts it short and an assembly adds its
              // allowance, shown under the measure.
              const cut = cuts[i] ?? null
              const problems = assemblyProblems.get(i)
              const isDropTarget =
                !!rowDrag && rowDrag.srcRow !== rowDrag.targetRow && rowDrag.targetRow === local
              // Search paints, it never filters: a hit keeps its place in the list so every
              // index-based operation around it stays correct.
              const isHit = !!matches?.has(i)
              const isActiveHit = activeMatch === i
              return (
                <CTableRow
                  key={i}
                  data-piece-flat={i}
                  className={
                    isActiveHit ? 'piece-hit piece-hit--active' : isHit ? 'piece-hit' : undefined
                  }
                  color={isError ? 'danger' : undefined}
                  style={rowDrag?.srcRow === local ? { opacity: 0.5 } : undefined}
                  onKeyDown={(e) => handleRowKeyDown(e, local)}
                >
                  <CTableDataCell className="text-center">
                    {/* Every control of the row is named after the column and the piece's number: the
                      header says which column, but a screen reader lands on the cell, not on it. */}
                    <CFormCheck
                      checked={selected.has(i)}
                      onChange={() => toggleSelect(i)}
                      aria-label={`Seleccionar pieza ${i + 1}`}
                    />
                  </CTableDataCell>
                  <CTableDataCell
                    className="text-center text-body-secondary"
                    style={{
                      position: 'relative',
                      width: 48,
                      ...(isDropTarget ? { boxShadow: 'inset 0 0 0 2px var(--cui-primary)' } : {}),
                    }}
                  >
                    <div className="d-flex align-items-center justify-content-center gap-1">
                      {renderRowHandle(local)}
                      <span>{i + 1}</span>
                    </div>
                  </CTableDataCell>
                  <CTableDataCell style={cellStyle(0, local, DIM_COL_W)}>
                    <CFormInput
                      size="sm"
                      type="number"
                      min={1}
                      data-row={local}
                      data-col={0}
                      data-field="height"
                      aria-label={`Largo de la pieza ${i + 1}`}
                      value={req.height}
                      onFocus={() => setActiveCell({ row: local, col: 0 })}
                      onChange={(e) => update(i, 'height', e.target.value)}
                      onKeyDown={(e) => handleKeyDown(e, local, 0)}
                    />
                    {cut && cut.heightOff !== 0 && (
                      <div
                        className="piece-cut-hint"
                        title={
                          cut.allowance
                            ? assemblyCutHint(
                                Number(req.height),
                                cut.height,
                                cut.heightHard,
                                cutRules,
                              )
                            : cutHint(Number(req.height), cut.height, cutRules.hardEdgeCutMm)
                        }
                      >
                        ✂ {cut.height}
                      </div>
                    )}
                    {renderHandle(local, 0)}
                  </CTableDataCell>
                  <CTableDataCell style={cellStyle(1, local, DIM_COL_W)}>
                    <CFormInput
                      size="sm"
                      type="number"
                      min={1}
                      data-row={local}
                      data-col={1}
                      data-field="width"
                      aria-label={`Ancho de la pieza ${i + 1}`}
                      value={req.width}
                      onFocus={() => setActiveCell({ row: local, col: 1 })}
                      onChange={(e) => update(i, 'width', e.target.value)}
                      onKeyDown={(e) => handleKeyDown(e, local, 1)}
                    />
                    {cut && cut.widthOff !== 0 && (
                      <div
                        className="piece-cut-hint"
                        title={
                          cut.allowance
                            ? assemblyCutHint(Number(req.width), cut.width, cut.widthHard, cutRules)
                            : cutHint(Number(req.width), cut.width, cutRules.hardEdgeCutMm)
                        }
                      >
                        ✂ {cut.width}
                      </div>
                    )}
                    {renderHandle(local, 1)}
                  </CTableDataCell>
                  <CTableDataCell style={cellStyle(2, local, 56)}>
                    <CFormInput
                      size="sm"
                      type="number"
                      min={0}
                      max={10000}
                      data-row={local}
                      data-col={2}
                      data-field="quantity"
                      aria-label={`Cantidad de la pieza ${i + 1}`}
                      value={req.quantity}
                      onFocus={() => setActiveCell({ row: local, col: 2 })}
                      onChange={(e) => update(i, 'quantity', e.target.value)}
                      onKeyDown={(e) => handleKeyDown(e, local, 2)}
                    />
                    {renderHandle(local, 2)}
                  </CTableDataCell>
                  <CTableDataCell style={cellStyle(3, local, LABEL_COL_W)}>
                    <CFormInput
                      size="sm"
                      data-row={local}
                      data-col={3}
                      data-field="label"
                      aria-label={`Etiqueta de la pieza ${i + 1}`}
                      value={req.label}
                      onFocus={() => setActiveCell({ row: local, col: 3 })}
                      onChange={(e) => update(i, 'label', e.target.value)}
                      onKeyDown={(e) => handleKeyDown(e, local, 3)}
                      placeholder="Puerta izq."
                    />
                    {renderHandle(local, 3)}
                  </CTableDataCell>
                  <CTableDataCell className="text-center">
                    <CFormCheck
                      checked={req.canRotate}
                      onChange={(e) => update(i, 'canRotate', e.target.checked)}
                      aria-label={`Rotar la pieza ${i + 1}`}
                    />
                  </CTableDataCell>
                  <CTableDataCell
                    style={bandingMissing ? { boxShadow: 'inset 0 0 0 2px var(--cui-danger)' } : {}}
                  >
                    <EdgesCell
                      req={req}
                      number={i + 1}
                      row={local}
                      boardEdgeBandings={boardEdgeBandings}
                      edgeBandings={edgeBandings}
                      byId={byId}
                      inUse={inUseBandings}
                      thickness={boardThickness}
                      hardMm={cutRules.hardEdgeCutMm}
                      container={container}
                      regionStyle={(field, col) => ({
                        ...cellStyle(col, local),
                        ...copiedStyle(field, i),
                      })}
                      renderHandle={(col) => renderHandle(local, col)}
                      onFocusCol={(col) => setActiveCell({ row: local, col })}
                      onNavigate={(e, col) => handleKeyDown(e, local, col)}
                      onChange={(next) => writeEdges(i, next)}
                      onPickTape={() => setPickerRow(local)}
                      onAssist={(text) => setAssist({ kind: 'edges', row: local, text })}
                    />
                  </CTableDataCell>
                  <CTableDataCell
                    data-copy-field="work"
                    style={{ ...cellStyle(WORK_COL, local), ...copiedStyle('work', i) }}
                  >
                    <WorkCell
                      req={req}
                      number={i + 1}
                      problems={problems}
                      assemblyMm={cutRules.assemblyAllowanceMm}
                      row={local}
                      col={WORK_COL}
                      onFocus={() => setActiveCell({ row: local, col: WORK_COL })}
                      onNavigate={(e) => handleKeyDown(e, local, WORK_COL)}
                      services={services}
                      known={known}
                      container={container}
                      onChange={(next) => writeWork(i, next)}
                      onAssist={() => setAssist({ kind: 'work', row: local })}
                    />
                    {renderHandle(local, WORK_COL)}
                  </CTableDataCell>
                  <CTableDataCell className="text-center">
                    <CDropdown alignment="end" portal container={container}>
                      <CDropdownToggle
                        size="sm"
                        variant="ghost"
                        color="secondary"
                        caret={false}
                        className="p-1"
                        title="Duplicar, agregar capa o eliminar"
                        aria-label={`Menú de la pieza ${i + 1}`}
                      >
                        <Icon name="overflow" />
                      </CDropdownToggle>
                      <CDropdownMenu>
                        <CDropdownItem as="button" type="button" onClick={() => duplicate(i)}>
                          <Icon name="copy" className="me-2" />
                          Duplicar pieza
                        </CDropdownItem>
                        {/* Another layer of this piece's assembly: the bare twin goes right below,
                          selected, so «Mover a» moves it when that layer is another board. */}
                        <CDropdownItem
                          as="button"
                          type="button"
                          title="Otra capa del ensamble: misma medida, sin canto"
                          onClick={() => addLayer(i)}
                        >
                          <Icon name="addLayer" className="me-2" />
                          Agregar capa de ensamble
                        </CDropdownItem>
                        <CDropdownItem
                          as="button"
                          type="button"
                          className="text-danger"
                          onClick={() => remove(i)}
                        >
                          <Icon name="delete" className="me-2" />
                          Eliminar pieza (Supr)
                        </CDropdownItem>
                      </CDropdownMenu>
                    </CDropdown>
                  </CTableDataCell>
                </CTableRow>
              )
            })}
            {rows.length === 0 && (
              <CTableRow>
                <CTableDataCell
                  colSpan={COLUMN_COUNT}
                  className="text-center text-body-secondary small py-3"
                >
                  Sin piezas en este material. Usa “Agregar pieza” o la entrada rápida.
                </CTableDataCell>
              </CTableRow>
            )}
          </CTableBody>
        </CTable>
      </div>

      {pickerReq && pickerRow != null && (
        <EdgeBandingPickerModal
          key={pickerRow}
          visible
          products={edgeBandings}
          value={String(pickerReq.edgeBanding.productId)}
          boardThickness={boardThickness}
          pieceLabel={pieceName(pickerReq, pickerRow)}
          container={container}
          onSelect={(p) => {
            setBandingProduct(flatOf(pickerRow), pickerReq, String(p.id))
            setPickerRow(null)
          }}
          onClear={() => {
            setBandingProduct(flatOf(pickerRow), pickerReq, '')
            setPickerRow(null)
          }}
          onClose={() => setPickerRow(null)}
        />
      )}
      {assist?.kind === 'edges' && assistReq && (
        <EdgesAssistant
          req={assistReq}
          pieceLabel={pieceName(assistReq, assist.row)}
          catalog={edgeBandings}
          boardEdgeBandings={boardEdgeBandings}
          byId={byId}
          inUse={inUseBandings}
          thickness={boardThickness}
          hardMm={cutRules.hardEdgeCutMm}
          initialText={assist.text}
          container={container}
          onChange={(next) => writeEdges(flatOf(assist.row), next)}
          onClose={closeAssist}
        />
      )}
      {assist?.kind === 'work' && assistReq && (
        <WorkAssistant
          req={assistReq}
          rows={editor.requirements}
          pieceLabel={pieceName(assistReq, assist.row)}
          services={services}
          problems={assemblyProblems.get(flatOf(assist.row))}
          assemblyMm={cutRules.assemblyAllowanceMm}
          container={container}
          onChange={(next) => writeWork(flatOf(assist.row), next)}
          onAddLayer={() => addLayer(flatOf(assist.row))}
          onClose={closeAssist}
        />
      )}
    </>
  )
}

export default PieceRowsTable
