import { useCallback, useState } from 'react'

import {
  additiveSpecialEdges,
  bandingFor,
  cloneRequirement,
  emptyRequirement,
  isRequirementEmpty,
  withMeasure,
} from './optimizerForm'
import type { MaterialForm, RequirementForm } from './optimizerForm'
import { seatSpecialEdges } from './specialEdges'
import { layerTwin, spreadAssemblyMark, withAssemblyCode } from './assemblyRows'
import { addWork, withWorkOf, withWorksOf } from './pieceWork'
import { isAssemblyCode } from './readWork'
import { splitWorks } from './workNotation'
import { nextAssemblyCode } from 'src/shared/utils/assembly'

// Campos que admiten "rellenar hacia abajo" (aplicar de una fila a varias).
export type FillableField =
  | 'materialUid'
  | 'height'
  | 'width'
  | 'quantity'
  | 'label'
  | 'canRotate'
  | 'hardEdgeCut'
  | 'edgeBanding'
  | 'edgeBandingSides'
  | 'edgeBandingProductId'
  | 'edgeBandingBandType'
  | 'specialEdges'
  // The whole «Taller» cell, or one half of it (the header's menu): the works, or the Ens code.
  | 'work'
  | 'pieceWork'
  | 'assemblyCode'
export type FillScope = 'all' | 'selected'

// Fields a pasted column of values can land in. The label and the workshop codes stay text (the rest
// are measurements, parsed as numbers), even when they look numeric: "02" is not "2".
export type PasteableField = 'height' | 'width' | 'quantity' | 'label' | 'work'

// Campos por los que se puede ordenar una tabla de grupo.
export type SortField = 'height' | 'width' | 'quantity' | 'label'
export type SortDir = 'asc' | 'desc'

const MAX_HISTORY = 20

// Clusters requirements so pieces of the same material are contiguous, in first-appearance order.
// The grouped view (MaterialGroups) relies on each material occupying a single contiguous
// flat-index range; the flat view (PiecesTable) is agnostic to order, so clustering is safe for both.
const clusterByMaterial = (rs: RequirementForm[]): RequirementForm[] => {
  const order: string[] = []
  const buckets = new Map<string, RequirementForm[]>()
  for (const r of rs) {
    let bucket = buckets.get(r.materialUid)
    if (!bucket) {
      bucket = []
      buckets.set(r.materialUid, bucket)
      order.push(r.materialUid)
    }
    bucket.push(r)
  }
  return order.flatMap((uid) => buckets.get(uid) ?? [])
}

// Contiguous flat-index range [start, end) of a material's block (assumes the list is clustered).
const rangeOf = (rs: RequirementForm[], uid: string): [number, number] => {
  const start = rs.findIndex((r) => r.materialUid === uid)
  if (start < 0) return [rs.length, rs.length]
  let end = start
  while (end < rs.length && rs[end]?.materialUid === uid) end++
  return [start, end]
}

// A row whose Canto is not '—': the only kind with a Tapacanto cell to fill (it is disabled otherwise).
const hasCanto = (r: RequirementForm): boolean => Object.values(r.edgeBanding.sides).some(Boolean)

// Where a fill takes its value from: the first index of `candidates`. Tapacanto skips the rows with
// no canto — their cell is empty and disabled — so a group whose first piece is a plain back panel
// does not blank every other row's tapacanto.
const fillSource = (
  rs: RequirementForm[],
  candidates: number[],
  field: FillableField,
): number | undefined =>
  field === 'edgeBandingProductId'
    ? candidates.find((i) => rs[i] !== undefined && hasCanto(rs[i]))
    : candidates[0]

// A row with a Canto from somewhere else: its special edges re-seated around it, or null when they
// do not fit beside it — a special edge adds to the Canto, so the two cannot share a side.
const withCopiedCanto = (
  r: RequirementForm,
  edgeBanding: RequirementForm['edgeBanding'],
): RequirementForm | null => {
  const specialEdges = seatSpecialEdges(edgeBanding.sides, r.specialEdges ?? [])
  return specialEdges ? { ...r, edgeBanding, specialEdges } : null
}

// Applies a single field value from `src` onto `r`. Edge-banding sub-fields are copied immutably.
// null when the row cannot take it: its Canto and its special edges would share a side, which the
// row's own controls never allow either. The fill leaves that row as it was and says so. The banding
// travels as its notation (`bandingFor`): a `1L` copied onto a piece whose other measure is the
// longer one lands on that piece's long side.
export const applyField = (
  r: RequirementForm,
  src: RequirementForm,
  field: FillableField,
): RequirementForm | null => {
  if (field === 'edgeBanding') {
    return withCopiedCanto(r, {
      productId: src.edgeBanding.productId,
      sides: bandingFor(src, r, src.edgeBanding.sides).sides,
      bandType: src.edgeBanding.bandType ?? '',
    })
  }
  if (field === 'edgeBandingSides') {
    return withCopiedCanto(r, {
      ...r.edgeBanding,
      sides: bandingFor(src, r, src.edgeBanding.sides).sides,
    })
  }
  if (field === 'edgeBandingProductId') {
    // A row with no canto keeps its disabled cell empty: a product stored there would beat the
    // board's coordinated one the day the row gets a canto. The band type travels along, as it does
    // when the tapacanto is picked by hand, so Tipo never contradicts the product.
    if (!hasCanto(r)) return r
    return {
      ...r,
      edgeBanding: {
        ...r.edgeBanding,
        productId: src.edgeBanding.productId,
        bandType: src.edgeBanding.bandType ?? '',
      },
    }
  }
  if (field === 'specialEdges') {
    // Re-seated around this row's own Canto: the source's sides mean a count per kind, not a place.
    const { special } = bandingFor(src, r, src.edgeBanding.sides, src.specialEdges ?? [])
    const specialEdges = seatSpecialEdges(r.edgeBanding.sides, special)
    return specialEdges ? { ...r, specialEdges } : null
  }
  if (field === 'edgeBandingBandType') {
    // Mirror the manual "Tipo" select: the band type and its coordinated tapacanto travel
    // together, so a drag-fill of this column doesn't leave target rows without a product.
    return {
      ...r,
      edgeBanding: {
        ...r.edgeBanding,
        bandType: src.edgeBanding.bandType ?? '',
        productId: src.edgeBanding.productId,
      },
    }
  }
  if (field === 'hardEdgeCut') {
    // Read as the rest of the editor reads it: a row from before the column has no key and is on.
    return { ...r, hardEdgeCut: src.hardEdgeCut !== false }
  }
  if (field === 'work') return withWorkOf(r, src)
  if (field === 'pieceWork') return withWorksOf(r, src)
  if (field === 'assemblyCode') return withAssemblyCode(r, src.assemblyCode ?? '')
  if (field === 'height' || field === 'width') return withMeasure(r, field, src[field])
  return { ...r, [field]: src[field] }
}

// What a fill says about the rows it left alone (see `applyField`); null when it reached them all.
export const skippedFillMessage = (field: FillableField, skipped: number): string | null => {
  if (skipped === 0) return null
  const pieces = skipped === 1 ? '1 pieza' : `${skipped} piezas`
  if (field === 'specialEdges') {
    return (
      `No se igualaron los cantos especiales en ${pieces}: su Canto ya cubre esos lados, ` +
      'y un canto especial se suma al Canto'
    )
  }
  return (
    `No se igualó el Canto en ${pieces}: sus cantos especiales ` +
    'ocupan esos lados; quítalos para cambiar el Canto'
  )
}

// The rows a fill reaches, with the source's value applied: `skipped` counts the ones that could
// not take it and were left as they were.
const fillRows = (
  rs: RequirementForm[],
  src: RequirementForm,
  srcIndex: number,
  field: FillableField,
  inTarget: (i: number) => boolean,
): { next: RequirementForm[]; skipped: number } => {
  let skipped = 0
  const next = rs.map((r, i) => {
    if (i === srcIndex || !inTarget(i)) return r
    const filled = applyField(r, src, field)
    if (filled) return filled
    skipped++
    return r
  })
  return { next, skipped }
}

// A cell copied with Ctrl+C, to paste onto any rows (Ctrl+V or «Pegar» in the selection bar): the
// column and the whole row it came from, because the fill rules read the source row — a Canto
// travels as its notation over the SOURCE's measures (`bandingFor`). `src` is that row object, which
// is also how the grid finds the cell to outline: rows are replaced on every edit, so a source that
// is edited or deleted just loses its outline, as Excel's marching ants do. The value stays copied.
export interface CopiedCell {
  field: FillableField
  src: RequirementForm
}

// The columns a cell can be copied from: the structured ones, whose control is a select or buttons
// (or tags) with no text to copy. The text columns keep the browser's own copy and paste. Their
// names, for the toast and the selection bar.
export const COPYABLE_FIELDS: Partial<Record<FillableField, string>> = {
  edgeBandingSides: 'Canto',
  edgeBandingBandType: 'Tipo de canto',
  edgeBandingProductId: 'Tapacanto',
  specialEdges: 'Cantos especiales',
  work: 'Taller',
}

// Pastes a copied cell onto `targets` (flat indices, any material), with the very rules of the fill
// arrow and the drag handle (`applyField`). `skipped` counts the rows that could not take it (their
// Canto and special edges would share a side); `noCanto`, the rows a Tapacanto was not written to
// because they have no canto — their cell is disabled, and a product there would beat the board's
// coordinated one the day they get a canto.
export const pasteCopiedRows = (
  rs: RequirementForm[],
  copied: CopiedCell,
  targets: Iterable<number>,
): { next: RequirementForm[]; skipped: number; noCanto: number } => {
  const inTarget = new Set(targets)
  const noCanto =
    copied.field === 'edgeBandingProductId'
      ? [...inTarget].filter((i) => rs[i] !== undefined && !hasCanto(rs[i])).length
      : 0
  return { ...fillRows(rs, copied.src, -1, copied.field, (i) => inTarget.has(i)), noCanto }
}

// What a paste says about the rows it left alone; null when it reached them all.
export const pasteNotice = (
  field: FillableField,
  skipped: number,
  noCanto: number,
): string | null => {
  const parts: string[] = []
  const skippedMessage = skippedFillMessage(field, skipped)
  if (skippedMessage) parts.push(skippedMessage)
  if (noCanto > 0) {
    const pieces = noCanto === 1 ? '1 pieza' : `${noCanto} piezas`
    parts.push(`${pieces} sin canto quedaron sin tapacanto`)
  }
  return parts.length ? parts.join('. ') : null
}

// A pasted value written into a text or measure column: a measure keeps the notation (`withMeasure`),
// and a workshop code takes the shop's form and joins the row's other works, or names its assembly.
export const writePasted = (
  r: RequirementForm,
  field: PasteableField,
  raw: string,
): RequirementForm => {
  const text = raw.trim()
  if (field === 'work') {
    return splitWorks(text).reduce((row, code) => {
      if (isAssemblyCode(code)) return withAssemblyCode(row, code)
      const next = addWork(row, code)
      return typeof next === 'string' ? row : next
    }, r)
  }
  if (field === 'label') return { ...r, label: text }
  const number = Number(text.replace(',', '.'))
  const value = Number.isFinite(number) ? number : text
  if (field === 'height' || field === 'width') return withMeasure(r, field, value)
  return { ...r, [field]: value }
}

// Comparator for a sortable field. Blank numeric cells sink to the bottom; labels sort locale-aware.
const compareBy = (a: RequirementForm, b: RequirementForm, field: SortField): number => {
  if (field === 'label') {
    return a.label.trim().localeCompare(b.label.trim(), 'es', { sensitivity: 'base' })
  }
  const an = Number(a[field])
  const bn = Number(b[field])
  const av = Number.isFinite(an) ? an : Infinity
  const bv = Number.isFinite(bn) ? bn : Infinity
  return av - bv
}

// Encapsulates the piece list and all bulk editing operations (paste, duplicate, fill-down,
// multi-select, focus, undo history). Follows the project style: flat state + immutable updates.
// Serves both the flat table (PiecesTable) and the grouped view (MaterialGroups): the list is kept
// clustered by material so each material owns a contiguous index range.
export const usePiecesEditor = (materials: MaterialForm[], initial?: RequirementForm[]) => {
  const firstUid = () => materials[0]?.uid ?? ''
  // `initial` is only used to hydrate the initial state (e.g. from autosave). Passing it in
  // subsequent renders does not reset the list: later edits take precedence.
  const [requirements, setRequirements] = useState<RequirementForm[]>(() =>
    clusterByMaterial(
      initial && initial.length
        ? initial.map(additiveSpecialEdges)
        : [emptyRequirement(firstUid())],
    ),
  )
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  // The cell copied with Ctrl+C (see `CopiedCell`). Outlives the paste, like Excel's clipboard.
  const [copied, setCopied] = useState<CopiedCell | null>(null)
  // Row index to focus after adding (consumed by the table and then cleared).
  const [focusRow, setFocusRow] = useState<number | null>(null)
  // Undo history stack. Stores snapshots before structural operations (not on every keystroke).
  const [history, setHistory] = useState<RequirementForm[][]>([])

  const clearFocus = useCallback(() => setFocusRow(null), [])

  // Saves current state to history then applies the updater. Do not use in `update` (keystroke).
  // Every structural edit ends with the assembly marks spread (`spreadAssemblyMark`): a fill or a
  // paste that writes an Ens code joins the unmarked rows sharing it.
  const applyWithHistory = (updater: (rs: RequirementForm[]) => RequirementForm[]) => {
    setHistory((h) => [...h.slice(-(MAX_HISTORY - 1)), requirements])
    setRequirements((rs) => spreadAssemblyMark(updater(rs)))
  }

  const undo = useCallback(() => {
    const prev = history[history.length - 1]
    if (!prev) return
    setHistory((h) => h.slice(0, -1))
    setRequirements(prev)
    setSelected(new Set())
  }, [history])

  // Flat table: adds a blank row inheriting the material from the last row (or the first available).
  const add = () => {
    applyWithHistory((rs) => {
      const inheritUid = rs[rs.length - 1]?.materialUid || firstUid()
      return [...rs, emptyRequirement(inheritUid)]
    })
    setFocusRow(requirements.length)
    setSelected(new Set())
  }

  // Grouped view: adds a blank row at the end of a specific material's group and focuses it.
  const addTo = (materialUid: string) => {
    const [, end] = rangeOf(requirements, materialUid)
    applyWithHistory((rs) => {
      const [, e] = rangeOf(rs, materialUid)
      const copy = [...rs]
      copy.splice(e, 0, emptyRequirement(materialUid))
      return copy
    })
    setFocusRow(end)
    setSelected(new Set())
  }

  // Adds imported/pasted rows. `replace` replaces the list; otherwise appends (replacing a single
  // blank row if that is all that exists). The result is reclustered so multi-material imports group.
  // Returns the resulting list so the caller can prune material groups that ended up with no pieces.
  const addMany = (incoming: RequirementForm[], replace: boolean): RequirementForm[] => {
    const rs = requirements
    // A draft or an import may carry rows saved when a special edge still replaced the Canto.
    const rows = incoming.map(additiveSpecialEdges)
    const next = replace
      ? clusterByMaterial(rows.length ? rows : [emptyRequirement(firstUid())])
      : rs.length === 1 && rs[0] && isRequirementEmpty(rs[0])
        ? clusterByMaterial(rows.length ? rows : rs)
        : clusterByMaterial([...rs, ...rows])
    setHistory((h) => [...h.slice(-(MAX_HISTORY - 1)), rs])
    setRequirements(next)
    setSelected(new Set())
    return next
  }

  const remove = (i: number) => {
    applyWithHistory((rs) => rs.filter((_, idx) => idx !== i))
    setSelected(new Set())
  }

  const removeSelected = () => {
    applyWithHistory((rs) => {
      const kept = rs.filter((_, i) => !selected.has(i))
      return kept.length ? kept : [emptyRequirement(firstUid())]
    })
    setSelected(new Set())
  }

  const duplicate = (i: number) => {
    applyWithHistory((rs) => {
      const src = rs[i]
      if (!src) return rs
      return [...rs.slice(0, i + 1), cloneRequirement(src), ...rs.slice(i + 1)]
    })
    setSelected(new Set())
  }

  const duplicateSelected = () => {
    applyWithHistory((rs) => {
      const out: RequirementForm[] = []
      rs.forEach((r, i) => {
        out.push(r)
        if (selected.has(i)) out.push(cloneRequirement(r))
      })
      return out
    })
    setSelected(new Set())
  }

  // «+ capa»: makes row `i` a layer of an assembly (the next free E-code when it has none) and adds
  // its bare twin right below, selected — so the selection bar's «Mover a» is one click away when
  // the other layer is another board.
  const addLayer = (i: number) => {
    const src = requirements[i]
    if (!src) return
    applyWithHistory((rs) => {
      const row = rs[i]
      if (!row) return rs
      const code = row.assemblyCode?.trim() || nextAssemblyCode(rs.map((r) => r.assemblyCode ?? ''))
      const marked = withAssemblyCode(row, code)
      return [...rs.slice(0, i), marked, layerTwin(marked, code), ...rs.slice(i + 1)]
    })
    setSelected(new Set([i + 1]))
  }

  const update = <K extends keyof RequirementForm>(
    i: number,
    field: K,
    value: RequirementForm[K],
  ) =>
    setRequirements((rs) => {
      if (field === 'height' || field === 'width') {
        // Its banding keeps the notation typed when the longer measure changes (`withMeasure`).
        return rs.map((r, idx) =>
          idx === i ? withMeasure(r, field, value as RequirementForm['height']) : r,
        )
      }
      if (field !== 'assemblyCode') {
        return rs.map((r, idx) => (idx === i ? { ...r, [field]: value } : r))
      }
      // The Ens code marks its row as a layer and joins the old rows already sharing it.
      return spreadAssemblyMark(
        rs.map((r, idx) =>
          idx === i ? withAssemblyCode(r, typeof value === 'string' ? value : '') : r,
        ),
      )
    })

  // Flat table: applies the value from the source row (first, or first selected) to the scope.
  // Every fill returns how many rows could not take the value (see `applyField`).
  const fillDown = (field: FillableField, scope: FillScope): number => {
    const rs = requirements
    const hasSel = scope === 'selected' && selected.size > 0
    const candidates = hasSel ? [...selected].sort((a, b) => a - b) : rs.map((_, i) => i)
    const srcIndex = fillSource(rs, candidates, field)
    const src = srcIndex === undefined ? undefined : rs[srcIndex]
    if (srcIndex === undefined || !src) return 0
    const { next, skipped } = fillRows(rs, src, srcIndex, field, (i) =>
      hasSel ? selected.has(i) : true,
    )
    applyWithHistory(() => next)
    return skipped
  }

  // Grouped view: applies the value from the group's source row (first, or first selected in the
  // group) to the rest of that material's group.
  const fillDownGroup = (materialUid: string, field: FillableField, scope: FillScope): number => {
    const rs = requirements
    const [start, end] = rangeOf(rs, materialUid)
    if (start >= end) return 0
    const selInGroup = [...selected].filter((i) => i >= start && i < end).sort((a, b) => a - b)
    const hasSel = scope === 'selected' && selInGroup.length > 0
    const candidates = hasSel
      ? selInGroup
      : Array.from({ length: end - start }, (_, k) => start + k)
    const srcIndex = fillSource(rs, candidates, field)
    const src = srcIndex === undefined ? undefined : rs[srcIndex]
    if (srcIndex === undefined || !src) return 0
    const { next, skipped } = fillRows(
      rs,
      src,
      srcIndex,
      field,
      (i) => i >= start && i < end && (hasSel ? selected.has(i) : true),
    )
    applyWithHistory(() => next)
    return skipped
  }

  // Copies the field value from row `srcIndex` to rows between srcIndex and targetIndex (inclusive),
  // without touching the source. Used by the drag fill handle. In the grouped view srcIndex and
  // targetIndex are always within one contiguous group, so the fill stays inside that group.
  const fillRange = (srcIndex: number, targetIndex: number, field: FillableField): number => {
    if (srcIndex === targetIndex) return 0
    const rs = requirements
    const src = rs[srcIndex]
    if (!src) return 0
    const lo = Math.min(srcIndex, targetIndex)
    const hi = Math.max(srcIndex, targetIndex)
    const { next, skipped } = fillRows(rs, src, srcIndex, field, (i) => i >= lo && i <= hi)
    applyWithHistory(() => next)
    setSelected(new Set())
    return skipped
  }

  // Grouped view: drag-reorders a row to another position WITHIN its material's block. `toFlat`
  // is clamped to the material's contiguous range so a row never crosses into another material
  // (cross-material moves go through `moveSelectedTo`). The moved row ends at index `to`.
  const moveRow = (fromFlat: number, toFlat: number) => {
    applyWithHistory((rs) => {
      const src = rs[fromFlat]
      if (!src) return rs
      const [start, end] = rangeOf(rs, src.materialUid)
      const to = Math.max(start, Math.min(toFlat, end - 1))
      if (to === fromFlat) return rs
      const copy = [...rs]
      copy.splice(fromFlat, 1)
      copy.splice(to, 0, src)
      return copy
    })
    setSelected(new Set())
  }

  // Sorts only the rows of a material's group by a field, preserving the rest of the list.
  const sortGroup = (materialUid: string, field: SortField, dir: SortDir) => {
    applyWithHistory((rs) => {
      const [start, end] = rangeOf(rs, materialUid)
      if (end - start <= 1) return rs
      const slice = rs.slice(start, end)
      slice.sort((a, b) => (dir === 'asc' ? 1 : -1) * compareBy(a, b, field))
      return [...rs.slice(0, start), ...slice, ...rs.slice(end)]
    })
    setSelected(new Set())
  }

  // Grouped view: applies a pure mapper to each row of a material's group. Used for automatic,
  // derived updates (e.g. re-inferring the coordinated tapacanto when the board changes), so it
  // does NOT push to the undo history and no-ops when the mapper changes nothing (keeps referential
  // identity to avoid effect loops).
  const updateGroup = (materialUid: string, mapper: (r: RequirementForm) => RequirementForm) =>
    setRequirements((rs) => {
      let changed = false
      const next = rs.map((r) => {
        if (r.materialUid !== materialUid) return r
        const mapped = mapper(r)
        if (mapped !== r) changed = true
        return mapped
      })
      return changed ? next : rs
    })

  const clear = () => {
    applyWithHistory(() => [emptyRequirement(firstUid())])
    setSelected(new Set())
  }

  // Drops the blank rows the grid accumulates (every "add piece" and every Enter on the last row
  // leaves one behind) so they never reach validation as "incomplete". Returns the resulting list,
  // like `addMany`, so the caller can build a payload from it in the same tick instead of waiting
  // for the next render. Undoable: a mis-click on Optimizar is recoverable with Ctrl+Z.
  const pruneEmpty = (): RequirementForm[] => {
    const rs = requirements
    const kept = rs.filter((r) => !isRequirementEmpty(r))
    const next = kept.length ? kept : [emptyRequirement(firstUid())]
    if (next.length === rs.length) return rs
    setHistory((h) => [...h.slice(-(MAX_HISTORY - 1)), rs])
    setRequirements(next)
    setSelected(new Set())
    return next
  }

  // Grouped view: moves every piece of `fromUid` to `toUid` (keep pieces when deleting a material).
  const movePiecesTo = (fromUid: string, toUid: string) => {
    applyWithHistory((rs) =>
      clusterByMaterial(
        rs.map((r) => (r.materialUid === fromUid ? { ...r, materialUid: toUid } : r)),
      ),
    )
    setSelected(new Set())
  }

  // Grouped view: moves the currently selected pieces to `toUid` (reassign material + recluster).
  // Supports one or many pieces, even spanning several source materials.
  const moveSelectedTo = (toUid: string) => {
    if (selected.size === 0) return
    applyWithHistory((rs) =>
      clusterByMaterial(rs.map((r, i) => (selected.has(i) ? { ...r, materialUid: toUid } : r))),
    )
    setSelected(new Set())
  }

  // Grouped view: removes every piece of a material (delete a material together with its pieces).
  const removePiecesOf = (uid: string) => {
    applyWithHistory((rs) => rs.filter((r) => r.materialUid !== uid))
    setSelected(new Set())
  }

  // Grouped view: clones every piece of `fromUid` into a new material `toUid`, inserting the copies
  // right after the source group's block (kept contiguous by clusterByMaterial).
  const duplicateGroup = (fromUid: string, toUid: string) => {
    applyWithHistory((rs) => {
      const clones = rs
        .filter((r) => r.materialUid === fromUid)
        .map((r) => ({ ...cloneRequirement(r), materialUid: toUid }))
      if (clones.length === 0) return rs
      const [, end] = rangeOf(rs, fromUid)
      return clusterByMaterial([...rs.slice(0, end), ...clones, ...rs.slice(end)])
    })
    setSelected(new Set())
  }

  // Pastes a column of values into `field` starting at `startIndex`. Overwrites existing rows and
  // creates new ones (cloned from the source row) when they run out; reclusters to keep groups intact.
  const pasteIntoField = (startIndex: number, field: PasteableField, rawValues: string[]) => {
    applyWithHistory((rs) => {
      if (rawValues.length === 0 || startIndex >= rs.length) return rs
      const src = rs[startIndex]
      if (!src) return rs
      const result = [...rs]
      rawValues.forEach((val, i) => {
        const target = startIndex + i
        const existing = result[target]
        if (existing) {
          result[target] = writePasted(existing, field, val)
        } else {
          result.push(writePasted(cloneRequirement(src), field, val))
        }
      })
      return clusterByMaterial(result)
    })
    setSelected(new Set())
  }

  // One pasted value written into `field` of every row in `targets` (the checked rows, any
  // material). The selection stays, so the next column can be pasted onto the same rows.
  const pasteIntoRows = (field: PasteableField, raw: string, targets: Iterable<number>) => {
    const inTarget = new Set(targets)
    applyWithHistory((rs) => rs.map((r, i) => (inTarget.has(i) ? writePasted(r, field, raw) : r)))
  }

  const copyCell = (flat: number, field: FillableField) => {
    const src = requirements[flat]
    if (src) setCopied({ field, src })
  }
  const clearCopied = useCallback(() => setCopied(null), [])

  // Pastes the copied cell onto `targets`; the counts of `pasteCopiedRows`. Keeps the selection.
  const pasteCopied = (targets: Iterable<number>): { skipped: number; noCanto: number } => {
    if (!copied) return { skipped: 0, noCanto: 0 }
    const { next, skipped, noCanto } = pasteCopiedRows(requirements, copied, targets)
    applyWithHistory(() => next)
    return { skipped, noCanto }
  }

  // Pastes complete rows starting at `startIndex`. Overwrites existing rows and appends the overflow.
  // `forceMaterialUid` (grouped view) pins every pasted row to one material; the flat view keeps each
  // row's parsed material. Reclusters so groups stay contiguous.
  const pasteRows = (startIndex: number, rows: RequirementForm[], forceMaterialUid?: string) => {
    applyWithHistory((rs) => {
      if (rows.length === 0 || startIndex >= rs.length) return rs
      const result = [...rs]
      rows.forEach((row, i) => {
        const withUid = forceMaterialUid != null ? { ...row, materialUid: forceMaterialUid } : row
        const target = startIndex + i
        if (target < result.length) result[target] = withUid
        else result.push(withUid)
      })
      return clusterByMaterial(result)
    })
    setSelected(new Set())
  }

  const toggleSelect = (i: number) =>
    setSelected((s) => {
      const next = new Set(s)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })

  const selectAll = (checked: boolean) =>
    setSelected(checked ? new Set(requirements.map((_, i) => i)) : new Set())

  // Adds/removes a set of row indices from the selection (grouped view "select all in group").
  const selectMany = (indices: number[], checked: boolean) =>
    setSelected((s) => {
      const next = new Set(s)
      indices.forEach((i) => (checked ? next.add(i) : next.delete(i)))
      return next
    })

  return {
    requirements,
    selected,
    focusRow,
    clearFocus,
    add,
    addTo,
    addMany,
    remove,
    removeSelected,
    duplicate,
    duplicateSelected,
    addLayer,
    update,
    fillDown,
    fillDownGroup,
    fillRange,
    moveRow,
    sortGroup,
    updateGroup,
    clear,
    pruneEmpty,
    movePiecesTo,
    moveSelectedTo,
    removePiecesOf,
    duplicateGroup,
    pasteIntoField,
    pasteIntoRows,
    pasteRows,
    copied,
    copyCell,
    clearCopied,
    pasteCopied,
    undo,
    canUndo: history.length > 0,
    toggleSelect,
    selectAll,
    selectMany,
  }
}

export type PiecesEditor = ReturnType<typeof usePiecesEditor>
