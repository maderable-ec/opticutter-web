import type { SelectOption } from 'src/shared/components/SearchableSelect'
import type { EdgeBandingProduct } from 'src/features/products/types'
import { workshopCodesLine } from 'src/shared/utils/workshopCodes'
import { stripBandingPrefix } from 'src/shared/utils/text'
import { cutSize, type CutSize, type SideBandTypes } from 'src/shared/utils/hardEdges'
import type { BandType, EdgeBandingForm, RequirementForm } from './optimizerForm'
import {
  BANDTYPE_ABBR,
  CANTO_NOTATIONS,
  displayedBandType,
  inferBandingProductId,
  notationFromSides,
  selectedSides,
  sidesFromNotation,
} from './optimizerForm'
import { cantoFits, seatSpecialEdges, specialEdgeFits } from './specialEdges'
import { sortBySide, type PieceMeasures } from 'src/shared/utils/specialEdges'
import type { EdgeSide } from './types'

// A piece's banding fields as the despiece edits them, and the piece as a list reads it. Two call
// sites edit the same three fields — the grid on a laptop (`PieceRowsTable`) and the sheet on a
// phone (`PieceEditSheet`) — so what each control DOES lives here once: a phone that inferred the
// tapacanto differently from the grid would quote a different job from the same clicks.

// Every tapacanto a piece might reference: the board's coordinated list first, then the whole
// catalogue (a tape picked from it on purpose is not in the coordinated list). Used to read a
// piece's band type off its assigned product.
export const bandingLookup = (
  boardEdgeBandings: EdgeBandingProduct[],
  edgeBandings: EdgeBandingProduct[],
): Map<string, EdgeBandingProduct> => {
  const map = new Map<string, EdgeBandingProduct>()
  for (const p of [...boardEdgeBandings, ...edgeBandings]) map.set(String(p.id), p)
  return map
}

// The Tapacanto choices for a piece: the board's coordinated tapes narrowed to the band type on
// screen, or the whole catalogue when the board has none of that type.
//
// A tape picked from the full catalogue (a deliberate contrast) is not in the coordinated list, and
// an option the select cannot find renders as the placeholder — so the assigned one is appended when
// missing. The label drops the catalogue's "TAPACANTO" prefix (the column already says it); the
// value and the code, which is searchable as the sublabel, keep the product as it is.
//
// `inUse` are the tapes already chosen on other rows of the despiece: the ones of this band type the
// list does not have go after it, marked «en uso», so a tape picked from the whole catalogue once is
// one click away on the next row.
export const tapacantoOptions = (
  eb: EdgeBandingForm,
  bandType: '' | BandType,
  boardEdgeBandings: EdgeBandingProduct[],
  edgeBandings: EdgeBandingProduct[],
  byId: Map<string, EdgeBandingProduct>,
  inUse: string[] = [],
): SelectOption[] => {
  const scoped = boardEdgeBandings.filter((p) => !bandType || p.attributes.bandType === bandType)
  const pool = scoped.length ? scoped : edgeBandings
  const options: SelectOption[] = [
    { value: '', label: '— Sin tapacanto —' },
    ...pool.map((p) => ({
      value: String(p.id),
      label: stripBandingPrefix(p.name),
      sublabel: p.code,
    })),
  ]
  for (const id of inUse) {
    const product = byId.get(id)
    if (!product || options.some((o) => o.value === id)) continue
    if (bandType && product.attributes.bandType !== bandType) continue
    options.push({
      value: id,
      label: stripBandingPrefix(product.name),
      sublabel: `${product.code} · en uso`,
    })
  }
  const assignedId = String(eb.productId)
  const assigned = assignedId ? byId.get(assignedId) : undefined
  if (assigned && !options.some((o) => o.value === assignedId)) {
    options.push({
      value: assignedId,
      label: stripBandingPrefix(assigned.name),
      sublabel: assigned.code,
    })
  }
  return options
}

// Canto: the sides named by the notation, on a piece of these measures (`L` is the pair along the
// longer one). The first time a piece gets any side, it also gets the board's coordinated tapacanto
// for its type — a banded piece with no tape cannot be quoted.
export const withCantoNotation = (
  eb: EdgeBandingForm,
  notation: string,
  boardEdgeBandings: EdgeBandingProduct[],
  m?: PieceMeasures | null,
): EdgeBandingForm => {
  const sides = sidesFromNotation(notation, m)
  const next = { ...eb, sides }
  if (Object.values(sides).some(Boolean) && !next.productId) {
    next.productId = inferBandingProductId(boardEdgeBandings, next.bandType)
  }
  return next
}

// The Canto of a whole piece: the notation above, with the piece's special edges re-seated around
// it — a `1L` special edge on `left` moves to `right` when the Canto takes `left`, the same piece.
// null when they do not fit beside it: a special edge adds to the Canto, so per kind the two band at
// most two sides. The select never offers such a Canto (`cantoOptions`); the fills skip the row.
export const withCanto = (
  r: RequirementForm,
  notation: string,
  boardEdgeBandings: EdgeBandingProduct[],
): RequirementForm | null => {
  const edgeBanding = withCantoNotation(r.edgeBanding, notation, boardEdgeBandings, r)
  const specialEdges = seatSpecialEdges(edgeBanding.sides, r.specialEdges ?? [])
  return specialEdges ? { ...r, edgeBanding, specialEdges } : null
}

export interface CantoOption {
  value: string
  label: string
  disabled: boolean
}

// The Canto select's options for a piece: the ones its special edges leave room for, and the rest
// shown but off, saying why — so the seller sees that `2L` exists and what holds it. `blank` is how
// the select names "no Canto" ('—' in the grid, 'Sin canto' on the phone).
export const cantoOptions = (r: RequirementForm, blank = '—'): CantoOption[] =>
  CANTO_NOTATIONS.map((n) => {
    const disabled = !cantoFits(n, r.specialEdges ?? [], r)
    const label = n === '—' ? blank : n
    return { value: n, label: disabled ? `${label} — ocupado por canto especial` : label, disabled }
  })

// Tipo: CS/CD, with THREE states. Pressing the type already shown returns to "unstated" (''), where
// the type is read off the assigned tape. The tape follows the type: the board's coordinated one
// for it, or the current one when the board has none.
export const withBandTypeToggle = (
  eb: EdgeBandingForm,
  pressed: BandType,
  shown: '' | BandType,
  boardEdgeBandings: EdgeBandingProduct[],
): EdgeBandingForm => {
  const bandType: '' | BandType = pressed === shown ? '' : pressed
  const productId = inferBandingProductId(boardEdgeBandings, bandType) || eb.productId
  return { ...eb, bandType, productId }
}

// Tapacanto: the tape, with the type kept in step with it so Tipo never contradicts the product.
export const withBandingProduct = (
  eb: EdgeBandingForm,
  productId: string,
  byId: Map<string, EdgeBandingProduct>,
): EdgeBandingForm => {
  const bandType =
    (byId.get(productId)?.attributes.bandType as BandType | undefined) ?? eb.bandType ?? ''
  return { ...eb, productId, bandType }
}

// --- One side at a time (the assistant) ------------------------------------------------------------

// What a side of the piece carries: nothing (''), the Canto's own tape (`canto`), or a tape of its
// own (its product id). One value per side is the additive rule by construction — a side cannot hold
// both — so the assistant needs none of the re-seating the notation does.
export const CANTO_CHOICE = 'canto'

export const sideChoice = (r: RequirementForm, side: EdgeSide): string =>
  (r.specialEdges ?? []).find((e) => e.side === side)?.productId ??
  (r.edgeBanding.sides[side] ? CANTO_CHOICE : '')

// The piece with one side changed, the others where they are. The first side given to the Canto also
// brings the board's coordinated tape, as picking a notation does (`withCantoNotation`).
export const withSideChoice = (
  r: RequirementForm,
  side: EdgeSide,
  choice: string,
  boardEdgeBandings: EdgeBandingProduct[],
): RequirementForm => {
  const isCanto = choice === CANTO_CHOICE
  const edgeBanding = {
    ...r.edgeBanding,
    sides: { ...r.edgeBanding.sides, [side]: isCanto },
  }
  if (isCanto && !edgeBanding.productId) {
    edgeBanding.productId = inferBandingProductId(boardEdgeBandings, edgeBanding.bandType)
  }
  const others = (r.specialEdges ?? []).filter((e) => e.side !== side)
  const specialEdges =
    choice && !isCanto ? sortBySide([...others, { side, productId: choice }]) : others
  return { ...r, edgeBanding, specialEdges }
}

// `BLN CS`: how the shop names a tape, for the options and the grid's narrow cell. The code when it
// has no alias (4 of 13.522 banded rows in December 2026).
export const tapeShortName = (p: EdgeBandingProduct): string =>
  p.alias?.trim().toUpperCase() || p.code

const tapeSublabel = (p: EdgeBandingProduct): string => {
  const abbr = BANDTYPE_ABBR[p.attributes.bandType as BandType]
  return [[tapeShortName(p), abbr].filter(Boolean).join(' '), p.code]
    .filter((part, k, all) => all.indexOf(part) === k)
    .join(' · ')
}

// The choices of one side: bare, the Canto, or any tape of the catalogue whose width covers the board
// — what the notation resolves to (`resolveSpecialEdge`), here picked by name. The tapes already in
// use in the despiece go first. The piece's own tape is left out, since that IS the Canto, unless the
// side already carries it.
export const sideOptions = (
  r: RequirementForm,
  side: EdgeSide,
  catalog: EdgeBandingProduct[],
  thickness: number | undefined,
  byId: Map<string, EdgeBandingProduct>,
  inUse: string[] = [],
): SelectOption[] => {
  const current = sideChoice(r, side)
  const own = byId.get(String(r.edgeBanding.productId))
  const option = (p: EdgeBandingProduct, note = ''): SelectOption => ({
    value: String(p.id),
    label: stripBandingPrefix(p.name),
    sublabel: tapeSublabel(p) + note,
  })
  const listed = catalog.filter(
    (p) => String(p.id) === current || (p !== own && specialEdgeFits(p, thickness)),
  )
  const used = new Set(inUse)
  const options = [
    { value: '', label: 'Sin canto' },
    {
      value: CANTO_CHOICE,
      label: 'Canto de la pieza',
      ...(own ? { sublabel: tapeSublabel(own) } : {}),
    },
    ...listed.filter((p) => used.has(String(p.id))).map((p) => option(p, ' · en uso')),
    ...listed.filter((p) => !used.has(String(p.id))).map((p) => option(p)),
  ]
  // A tape the active catalogue no longer has still has to show as what the side carries.
  if (!options.some((o) => o.value === current)) {
    options.push({ value: current, label: 'Tapacanto fuera del catálogo activo' })
  }
  return options
}

// --- The cut size ---------------------------------------------------------------------------------

// The size the rule WOULD cut a piece at: its final size minus `hardMm` (the setting,
// `CutRules.hardEdgeCutMm`) per side with a hard tape (`shared/utils/hardEdges.ts`), whatever «✂ CD»
// says. Each side's type is read off the PRODUCT it gets — the Canto's tape on its sides, a canto
// especial's own on its side — exactly as the API reads it; the Tipo toggle is not sent, so a CD
// with no hard tape behind it takes nothing off there either. null while a measure is not a
// positive number.
const ruleCutSize = (
  r: RequirementForm,
  byId: Map<string, EdgeBandingProduct>,
  hardMm: number,
): CutSize | null => {
  const height = Number(r.height)
  const width = Number(r.width)
  if (!(height > 0) || !(width > 0)) return null
  const types: SideBandTypes = {}
  const auto = byId.get(String(r.edgeBanding.productId))?.attributes.bandType
  for (const side of selectedSides(r.edgeBanding)) types[side] = auto
  for (const e of r.specialEdges ?? []) types[e.side] = byId.get(e.productId)?.attributes.bandType
  return cutSize(height, width, types, hardMm)
}

// Whether «✂ CD» means anything for this piece: some hard tape would cut it short. A piece with no
// hard tape is cut at its final size either way, so the grid shows the tick greyed out.
export const hasHardCut = (
  r: RequirementForm,
  byId: Map<string, EdgeBandingProduct>,
  hardMm: number,
): boolean => {
  const cut = ruleCutSize(r, byId, hardMm)
  return !!cut && cut.heightOff + cut.widthOff > 0
}

// The size the saw cuts a piece at: the rule's, unless the seller unticked «✂ CD» for the piece —
// then its final size, as the API does (`requirement_cut_size`). null while a measure is not a
// positive number.
export const pieceCutSize = (
  r: RequirementForm,
  byId: Map<string, EdgeBandingProduct>,
  hardMm: number,
): CutSize | null => {
  if (r.hardEdgeCut !== false) return ruleCutSize(r, byId, hardMm)
  const height = Number(r.height)
  const width = Number(r.width)
  return height > 0 && width > 0 ? cutSize(height, width, {}, hardMm) : null
}

// Some row is cut short by a hard tape: the group explains the ✂ once, above its pieces.
export const anyHardCut = (
  rows: RequirementForm[],
  byId: Map<string, EdgeBandingProduct>,
  hardMm: number,
): boolean =>
  rows.some((r) => {
    const cut = pieceCutSize(r, byId, hardMm)
    return !!cut && cut.heightOff + cut.widthOff > 0
  })

// --- Reading a piece (the phone's list) --------------------------------------------------------

export interface PieceReadout {
  // '' when the piece has none; the list says "Sin etiqueta".
  label: string
  // "720 × 560"; a missing measure reads "?", and a piece with neither is ''.
  dims: string
  // null while the quantity is not a positive number.
  quantity: number | null
  // The Canto column in the shop's notation plus its type ("1L1C CS"); null when unbanded.
  canto: string | null
  // Cantos especiales, counted per TAPE as the grid tags them (two sides in BLN are one).
  specialTapes: number
  // Workshop codes with the service word ("Abis B2 · Ran R1"); '' for none.
  codes: string
  // "600 × 398" when a hard tape cuts the piece short (or "605 × 403", a layer of an assembly); null
  // when it is cut at its final size.
  cutDims: string | null
}

// `cut` is the row's cut over the whole despiece (`assemblyRowCuts`): a layer of an assembly is not
// cut at the size its own row alone would give.
export const pieceReadout = (
  r: RequirementForm,
  byId: Map<string, EdgeBandingProduct>,
  cut: CutSize | null,
): PieceReadout => {
  const h = String(r.height ?? '').trim()
  const w = String(r.width ?? '').trim()
  const qty = Number(r.quantity)
  const notation = notationFromSides(r.edgeBanding.sides, r)
  const bandType = displayedBandType(r.edgeBanding, byId)
  return {
    label: r.label.trim(),
    dims: h || w ? `${h || '?'} × ${w || '?'}` : '',
    quantity: qty > 0 ? qty : null,
    canto: notation === '—' ? null : bandType ? `${notation} ${BANDTYPE_ABBR[bandType]}` : notation,
    specialTapes: new Set((r.specialEdges ?? []).map((e) => e.productId)).size,
    codes: workshopCodesLine(r),
    cutDims: cut && (cut.heightOff || cut.widthOff) ? `${cut.height} × ${cut.width}` : null,
  }
}
