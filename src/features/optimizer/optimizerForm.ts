import type { BoardProduct, EdgeBandingProduct } from 'src/features/products/types'
import type { AdditionalService } from 'src/features/services/types'
import { hasWorkshopCodes } from 'src/shared/utils/workshopCodes'
import {
  OTHER_PAIR,
  longSides,
  sortBySide,
  widthIsLonger,
  type PieceMeasures,
} from 'src/shared/utils/specialEdges'
import type {
  EdgeSide,
  InlineMaterialInput,
  MaterialInput,
  MaterialSourceKind,
  PieceWorkInput,
  PoolFillOrder,
  RequirementInput,
} from './types'
import { rowWorks, type OldWorkField } from './readWork'

// --- Form model (during editing; numbers may be '' while the user is typing) ---

// A client/company offcut attached to another material: extra finite stock of the
// SAME material, so the optimizer can pack a group's pieces across the anchor +
// its offcuts. The anchor is usually a catalog board, but it can be another
// retazo — that is how a job cut only on the client's material is expressed.
export type OffcutSource = 'clientOffcut' | 'companyOffcut'

// A retazo is a physical piece somebody owns, so its supply is finite and its
// cost is only the workshop's business: the client's own material is never
// billed (the API coerces it to 0 regardless of what we send).
export const isOffcutSource = (source: MaterialSourceKind): source is OffcutSource =>
  source === 'clientOffcut' || source === 'companyOffcut'

export interface OffcutForm {
  uid: string
  source: OffcutSource
  label: string
  height: number | string
  width: number | string
  thickness: number | string
  costPerUnit: number | string
  quantity: number | string
}

// One group = "where the material for these pieces comes from": a catalog board,
// a set of retazos, or both. There is deliberately no `source` here any more.
// The API needs one material to be the pool's ANCHOR and the rest to hang off it,
// but which retazo plays that role is an implementation detail of `buildPayload`
// — physically they are the same thing, and making the seller nominate one was
// the single most confusing part of the old card.
export interface MaterialForm {
  uid: string
  // Catalog board product id. Empty = no board: the pieces are cut on `offcuts`
  // alone, which is how a job on the client's own retazos is expressed.
  boardId: string
  // Free text the CSV import writes to tell board-less groups apart before a
  // board is picked.
  label: string
  // Retazos of this same material. `fillOrder` only means something next to a
  // board, since it decides board-vs-retazo priority.
  offcuts?: OffcutForm[]
  fillOrder?: PoolFillOrder
  // Catalog boards only: is this board billed at the quote's price level rather than the list
  // price? Lives on the material rather than in a Set keyed by materialKey because a field rides
  // along in the autosave and in saved drafts for free. The Set the table reads is derived, and
  // keyed by the CANONICAL uid — see `canonicalMaterialKeys`.
  applyPriceLevel?: boolean
  // Catalog boards only: the client takes the WHOLE board even where the optimizer billed a half
  // one, keeping the uncut half. Lives on the material for the same reasons as `applyPriceLevel`,
  // and like it, it never re-runs the search — the cached plan is reshaped.
  wholeBoard?: boolean
  // Any group: cut this material and its retazos WITHOUT the configured trim margins. Unlike the
  // two marks above it changes the GEOMETRY, so it is part of the optimize hash and part of the
  // canonical key — two blocks of the same board that disagree about it cannot share a sheet.
  skipTrim?: boolean
}

export interface EdgeBandingForm {
  productId: string // '' = no edge banding product selected
  sides: Record<EdgeSide, boolean>
  // User's soft/hard intent ('' = auto/derived from the selected product). Drives which
  // coordinated tapacanto (productId) is inferred; NOT sent in the API payload.
  bandType?: '' | BandType
}

// A canto especial: one side banded with a tape of its own, ADDED to the auto banding on a side the
// Canto column leaves bare — the two never share a side. Only the resolved product is kept — the
// type and the alias the seller typed are the product's, read back from the catalog to display it.
// See `specialEdges.ts`.
export interface SpecialEdgeForm {
  side: EdgeSide
  productId: string
}

// One work of the shop on a piece (the «Taller» column), as typed. `serviceId` is '' while the text
// says which service it is (`readWork`): it is set when the seller picked one by hand for a text no
// rule reads, or by an earlier save, and `units` counts only then.
export interface PieceWorkForm {
  text: string
  serviceId: string
  units: number
}

export interface RequirementForm {
  materialUid: string
  height: number | string
  width: number | string
  quantity: number | string
  label: string
  canRotate: boolean
  // The hard-edge rule (`shared/utils/hardEdges.ts`): each side with a hard tape cut 1 mm short.
  // On unless the seller unticks «✂ CD». Read with `!== false`: an autosave, a draft or a pre-order
  // from before the column existed comes back without the key, and those were all cut under it.
  hardEdgeCut: boolean
  edgeBanding: EdgeBandingForm
  // Cantos especiales, at most one per side. Read with `?? []`: an autosave, a draft or a pre-order
  // from before the column existed comes back without the key.
  specialEdges: SpecialEdgeForm[]
  // The shop's work on the piece. Read with `?? []`: a row from before it was a list has none, and
  // carries the codes below instead.
  work: PieceWorkForm[]
  // Workshop codes; '' = no such work. Only `assemblyCode` is still written: the other three are how a
  // quote or an autosave from before `work` comes back, and `buildPayload` moves them there once the
  // catalog reads them. Read with `?? ''`: an older row comes back without the keys.
  hingingCode: string
  groovingCode: string
  assemblyCode: string
  divisionCode: string
  // The ensamble rule (`shared/utils/assembly.ts`): this row is a layer of the assembly its Ens code
  // names, cut 5 mm large and alike its other layers. Set by the grid whenever it writes the code
  // (`assemblyRows.withAssemblyCode`); a quote or an autosave from before the rule comes back
  // without it and keeps its plan. Read as truthy.
  assemblyAllowance: boolean
}

export const SOURCE_LABELS: Record<MaterialSourceKind, string> = {
  catalog: 'Catálogo',
  manual: 'Manual',
  companyOffcut: 'Retazo empresa',
  clientOffcut: 'Retazo cliente',
}

// Sides in the canonical contract order (top, bottom, left, right) with their display labels.
export const EDGE_SIDES: { key: EdgeSide; label: string }[] = [
  { key: 'top', label: 'Superior' },
  { key: 'bottom', label: 'Inferior' },
  { key: 'left', label: 'Izquierdo' },
  { key: 'right', label: 'Derecho' },
]

let seq = 0
export const nextUid = () => `mat-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const emptyEdgeBanding = (): EdgeBandingForm => ({
  productId: '',
  sides: { top: false, bottom: false, left: false, right: false },
  bandType: '',
})

export const emptyMaterial = (): MaterialForm => ({
  uid: nextUid(),
  boardId: '',
  label: '',
  offcuts: [],
  fillOrder: 'auto',
  applyPriceLevel: false,
  wholeBoard: false,
  skipTrim: false,
})

// Legacy autosaves, drafts and pre-orders carry the pre-modal shape, where a
// group could BE a retazo (`source` + inline dims) with its siblings nested. That
// asymmetry is gone, so the old anchor becomes just another row in `offcuts` and
// every consumer below sees one shape. Cheap and idempotent: a group that already
// has no `source` passes straight through.
interface LegacyMaterialForm extends MaterialForm {
  source?: MaterialSourceKind
  height?: number | string
  width?: number | string
  thickness?: number | string
  costPerUnit?: number | string
  quantity?: number | string
}

export const normalizeMaterial = (m: MaterialForm): MaterialForm => {
  const legacy = m as LegacyMaterialForm
  if (!legacy.source || legacy.source === 'catalog') {
    return {
      uid: m.uid,
      boardId: m.boardId ?? '',
      label: m.label ?? '',
      offcuts: m.offcuts ?? [],
      fillOrder: m.fillOrder,
      applyPriceLevel: m.applyPriceLevel,
      wholeBoard: m.wholeBoard,
      skipTrim: m.skipTrim,
    }
  }
  const anchor: OffcutForm = {
    uid: nextUid(),
    source: legacy.source === 'companyOffcut' ? 'companyOffcut' : 'clientOffcut',
    label: legacy.label ?? '',
    height: legacy.height ?? '',
    width: legacy.width ?? '',
    thickness: legacy.thickness ?? '',
    costPerUnit: legacy.costPerUnit ?? '',
    quantity: legacy.quantity ?? 1,
  }
  return {
    uid: m.uid,
    boardId: '',
    label: '',
    offcuts: [anchor, ...(m.offcuts ?? [])],
    fillOrder: m.fillOrder,
    applyPriceLevel: m.applyPriceLevel,
    wholeBoard: m.wholeBoard,
    skipTrim: m.skipTrim,
  }
}

export const normalizeMaterials = (materials: MaterialForm[]): MaterialForm[] =>
  materials.map(normalizeMaterial)

export const emptyOffcut = (source: OffcutSource = 'clientOffcut'): OffcutForm => ({
  uid: nextUid(),
  source,
  label: '',
  height: '',
  width: '',
  thickness: '',
  costPerUnit: '',
  quantity: 1,
})

export const isOffcutValid = (o: OffcutForm): boolean =>
  Number(o.height) > 0 && Number(o.width) > 0 && Number(o.thickness) > 0

// Deep-clone a material with FRESH uids (material + each offcut) for duplication.
// Offcut uids become payload material keys, so they must be unique per material.
export const cloneMaterial = (m: MaterialForm): MaterialForm => ({
  ...m,
  uid: nextUid(),
  offcuts: m.offcuts ? m.offcuts.map((o) => ({ ...o, uid: nextUid() })) : m.offcuts,
})

// Valid offcuts attached to this material. Any anchor may carry them: a catalog
// board (board + retazos) or a retazo (retazos only).
export const validOffcuts = (m: MaterialForm): OffcutForm[] =>
  (m.offcuts ?? []).filter(isOffcutValid)

export const hasOffcuts = (m: MaterialForm): boolean => validOffcuts(m).length > 0

export const emptyRequirement = (materialUid = ''): RequirementForm => ({
  materialUid,
  height: '',
  width: '',
  quantity: 0,
  label: '',
  canRotate: false,
  hardEdgeCut: true,
  edgeBanding: emptyEdgeBanding(),
  specialEdges: [],
  work: [],
  hingingCode: '',
  groovingCode: '',
  assemblyCode: '',
  divisionCode: '',
  assemblyAllowance: false,
})

// A starter group the user never touched: nothing filled in at all. Used after a
// CSV import to drop the blank card the page opens with once the import brought its own groups.
export const isPristineMaterial = (m: MaterialForm): boolean =>
  !m.boardId && !m.label.trim() && (m.offcuts ?? []).length === 0

// A group can be cut from as soon as it names a board OR carries one usable
// retazo. Both together is the mixed pool; neither is a card the seller has not
// finished filling in.
export const isMaterialValid = (m: MaterialForm): boolean =>
  !!m.boardId || validOffcuts(m).length > 0

export const selectedSides = (eb: EdgeBandingForm): EdgeSide[] =>
  EDGE_SIDES.filter((s) => eb.sides[s.key]).map((s) => s.key)

export const hasEdgeBanding = (eb: EdgeBandingForm): boolean => selectedSides(eb).length > 0

// The Canto column's sides that carry the auto tapacanto. Every side the Canto bands since special
// edges add rather than replace; the filter only matters for a row saved before that, until
// `additiveSpecialEdges` normalizes it on the way in.
export const autoBandedSides = (r: RequirementForm): EdgeSide[] => {
  const taken = new Set((r.specialEdges ?? []).map((e) => e.side))
  return selectedSides(r.edgeBanding).filter((side) => !taken.has(side))
}

// A row saved when a canto especial still REPLACED the Canto on its side (an autosave, a draft, a
// quote) comes in with both on one side. It is read as what it always meant: the side goes to the
// special edge and leaves the Canto — `2L` + a special `1L` becomes `1L` + `1L`, the same tapes on
// the same sides, the same metres. The backend coerces it the same way
// (`Requirement._special_edges_add_to_the_canto`). A row with no overlap comes back as it was, the
// same object.
export const additiveSpecialEdges = (r: RequirementForm): RequirementForm => {
  const special = r.specialEdges ?? []
  if (!special.some((e) => r.edgeBanding.sides[e.side])) return r
  const sides = { ...r.edgeBanding.sides }
  for (const e of special) sides[e.side] = false
  return { ...r, edgeBanding: { ...r.edgeBanding, sides } }
}

// A piece has edge-banding sides selected but no tapacanto (product) chosen. Allowed for a raw
// optimize (geometry only, productId assigned later), but must be resolved before quoting so the
// banding can be priced and drawn — otherwise it produces an unidentified/unpriced banding line.
// Only the Canto's sides count: a canto especial names its own tape.
export const needsBandingProduct = (r: RequirementForm): boolean =>
  autoBandedSides(r).length > 0 && !r.edgeBanding.productId

// Flat indices of pieces with sides defined but no tapacanto — used to block quoting and flag rows.
export const piecesMissingBandingProduct = (requirements: RequirementForm[]): number[] =>
  requirements.reduce<number[]>((acc, r, i) => {
    if (needsBandingProduct(r)) acc.push(i)
    return acc
  }, [])

// Valid material uids: pieces may only reference one of these.
export const validMaterialUids = (materials: MaterialForm[]): Set<string> =>
  new Set(materials.filter(isMaterialValid).map((m) => m.uid))

// A piece is valid (included in optimization) if it references a valid material, has dimensions > 0
// and a declared quantity > 0.
export const isRequirementValid = (r: RequirementForm, validUids: Set<string>): boolean =>
  validUids.has(r.materialUid) &&
  Number(r.height) > 0 &&
  Number(r.width) > 0 &&
  Number(r.quantity) > 0

// A "blank" row (just added, untouched): not highlighted as an error even if invalid.
export const isRequirementEmpty = (r: RequirementForm): boolean =>
  r.height === '' &&
  r.width === '' &&
  !r.label.trim() &&
  !hasEdgeBanding(r.edgeBanding) &&
  !r.specialEdges?.length &&
  !r.work?.length &&
  !hasWorkshopCodes(r)

// Deep clone of a piece (edgeBanding.sides is an object) used when duplicating rows.
export const cloneRequirement = (r: RequirementForm): RequirementForm => ({
  ...r,
  edgeBanding: {
    productId: r.edgeBanding.productId,
    sides: { ...r.edgeBanding.sides },
    bandType: r.edgeBanding.bandType ?? '',
  },
  specialEdges: (r.specialEdges ?? []).map((e) => ({ ...e })),
  work: (r.work ?? []).map((w) => ({ ...w })),
})

export interface PiecesSummary {
  pieces: number // valid rows
  units: number // Σ quantity of valid rows
  areaM2: number // Σ height·width·qty / 1e6
  invalid: number // rows with data but invalid
}

export const piecesSummary = (
  requirements: RequirementForm[],
  materials: MaterialForm[],
): PiecesSummary => {
  const validUids = validMaterialUids(materials)
  let pieces = 0
  let units = 0
  let areaM2 = 0
  let invalid = 0
  for (const r of requirements) {
    if (isRequirementValid(r, validUids)) {
      const qty = Number(r.quantity)
      pieces += 1
      units += qty
      areaM2 += (Number(r.height) * Number(r.width) * qty) / 1_000_000
    } else if (!isRequirementEmpty(r)) {
      invalid += 1
    }
  }
  return { pieces, units, areaM2, invalid }
}

// A row the user started but left unusable. `piecesSummary` only counts these; optimizing needs to
// say which row and what is missing, so the user can fix it without hunting through the grid.
export interface RequirementIssue {
  index: number // flat index into requirements (displayed as index + 1)
  reasons: string[]
}

export const requirementIssues = (
  requirements: RequirementForm[],
  materials: MaterialForm[],
): RequirementIssue[] => {
  const validUids = validMaterialUids(materials)
  const issues: RequirementIssue[] = []
  requirements.forEach((r, index) => {
    // Blank rows are dropped before this runs, so anything invalid here is genuinely half-filled.
    if (isRequirementEmpty(r) || isRequirementValid(r, validUids)) return
    const reasons: string[] = []
    if (!validUids.has(r.materialUid)) reasons.push('sin material definido')
    if (!(Number(r.height) > 0)) reasons.push('falta el largo')
    if (!(Number(r.width) > 0)) reasons.push('falta el ancho')
    if (!(Number(r.quantity) > 0)) reasons.push('falta la cantidad')
    issues.push({ index, reasons })
  })
  return issues
}

// Human-readable label for a material, used in the pieces dropdown and diagram.
export const offcutLabel = (o: OffcutForm): string => {
  if (o.label.trim()) return o.label.trim()
  const dims = [o.height, o.width, o.thickness].filter((v) => v !== '' && v != null).join('×')
  return dims ? `${SOURCE_LABELS[o.source]} ${dims}` : SOURCE_LABELS[o.source]
}

export const materialLabel = (m: MaterialForm, boards: BoardProduct[]): string => {
  if (m.boardId) {
    // Product id may arrive as a number at runtime; compare as string to be safe.
    const b = boards.find((x) => String(x.id) === String(m.boardId))
    if (b) return `${b.name} (${b.code})`
  }
  // No board: the group is named after the retazo the pieces will be cut on.
  const [first] = validOffcuts(m)
  if (first) return offcutLabel(first)
  // CSV import pre-labels a group with the text that created it, before a board is picked.
  return m.label.trim() || 'Material sin definir'
}

export interface BuiltPayload {
  materials: MaterialInput[]
  requirements: RequirementInput[]
  validCount: number
}

// Maps each material uid to the key its pieces — and its payload entry — will actually use. Catalog
// boards collapse onto the first block that uses that productId AND cuts it the same way;
// everything else maps to itself. A catalog board with attached offcuts stays DISTINCT (it anchors
// a pool) so merging can't break the pool link. Invalid materials are absent, so every caller falls
// back to the uid itself.
//
// `skipTrim` is part of the merge key because it is GEOMETRY, not billing: a board cut without the
// refilado and the same board squared cannot be the same physical sheet, so two blocks that
// disagree stay two payload materials and two pools. The visible price of that: the seller sees the
// board twice in the costs table and on the order. The alternative — merging and OR-ing, the way
// the billing marks do — would silently cut one group's pieces under the other group's rule.
//
// Exported because the per-board marks have to agree with it: the summary shows ONE row per payload
// material, so a mark ticked on that row belongs to the whole merged group, not to whichever block
// happened to be canonical.
export const canonicalMaterialKeys = (materials: MaterialForm[]): Map<string, string> => {
  const canonicalKey = new Map<string, string>()
  const catalogCanonical = new Map<string, string>()
  for (const m of materials.filter(isMaterialValid)) {
    if (m.boardId && !hasOffcuts(m)) {
      const mergeKey = `${Number(m.boardId)}|${m.skipTrim ? 1 : 0}`
      const existing = catalogCanonical.get(mergeKey)
      if (existing) {
        canonicalKey.set(m.uid, existing)
      } else {
        catalogCanonical.set(mergeKey, m.uid)
        canonicalKey.set(m.uid, m.uid)
      }
    } else {
      canonicalKey.set(m.uid, m.uid)
    }
  }
  return canonicalKey
}

// The two BILLING marks of a merged group, OR-ed onto its canonical key. They are properties of
// the BOARD, not of the block: the seller sees one summary row per board and ticks that. The
// toggles write every block of a group, so this only has to settle quotes saved before they did.
//
// `skipTrim` is deliberately NOT here: OR-ing a geometric decision would cut one group's pieces
// under another group's rule. It rides in the canonical key instead, so every block merged into a
// group already agrees about it and `buildPayload` can read it straight off the canonical block.
const mergedMarks = (
  materials: MaterialForm[],
  canonicalKey: Map<string, string>,
): Map<string, { applyPriceLevel: boolean; wholeBoard: boolean }> => {
  const marks = new Map<string, { applyPriceLevel: boolean; wholeBoard: boolean }>()
  for (const m of materials) {
    if (!m.boardId) continue
    const key = canonicalKey.get(m.uid)
    if (!key) continue
    const acc = marks.get(key)
    marks.set(key, {
      applyPriceLevel: !!acc?.applyPriceLevel || !!m.applyPriceLevel,
      wholeBoard: !!acc?.wholeBoard || !!m.wholeBoard,
    })
  }
  return marks
}

// The client's own retazo is never billed: the shop charges the cutting and the
// banding as additional services instead. Zeroed here as well as server-side so
// the staleness signature and the payload agree with what the UI shows.
const offcutCost = (o: OffcutForm): number =>
  o.source === 'clientOffcut' ? 0 : Number(o.costPerUnit) || 0

// One retazo as a payload material. ``key`` is passed in because the pool's
// ANCHOR is emitted under the GROUP's uid — that is what keeps the requirements,
// which point at the group, resolving — while its siblings keep their own.
const offcutInput = (o: OffcutForm, key: string, poolKey?: string): InlineMaterialInput => ({
  key,
  source: o.source,
  height: Number(o.height),
  width: Number(o.width),
  thickness: Number(o.thickness),
  costPerUnit: offcutCost(o),
  label: o.label.trim() || undefined,
  quantity: Number(o.quantity) || 1,
  ...(poolKey ? { poolKey } : {}),
})

// Builds the contract's materials[] + requirements[] from form state. Each material uses its `uid`
// as `key`; pieces reference it via `materialKey`. Only materials actually used by a valid piece are included.
// Catalog materials pointing to the same board are merged into a single payload material so the
// endpoint never receives duplicates (e.g. after duplicating a material or picking the same board in
// two blocks); their pieces are re-pointed to the first block's key. Inline materials (offcuts) stay
// distinct even when their dimensions coincide.
export const buildPayload = (
  materials: MaterialForm[],
  requirements: RequirementForm[],
  // The catalog that reads the works (`readWork`). Without it (not loaded, a designer's project, the
  // saved quote's page) every work travels as it is stored.
  services: AdditionalService[] = [],
): BuiltPayload => {
  const validMaterials = materials.filter(isMaterialValid)
  const validUids = validMaterialUids(materials)

  const canonicalKey = canonicalMaterialKeys(materials)
  const marks = mergedMarks(validMaterials, canonicalKey)

  // One payload material per canonical group. With a board it is the catalog
  // entry and every retazo hangs off it; without one, the FIRST retazo takes the
  // group's key and becomes the anchor the rest hang off. Either way the pieces
  // keep pointing at the group and never at a retazo — which is why the seller
  // never has to nominate one.
  const mappedMaterials: MaterialInput[] = []
  const pooledOffcuts: InlineMaterialInput[] = []
  for (const m of validMaterials) {
    if (canonicalKey.get(m.uid) !== m.uid) continue
    const retazos = validOffcuts(m)

    if (m.boardId) {
      const base = {
        key: m.uid,
        source: 'catalog' as const,
        productId: Number(m.boardId),
        // Read off the merged marks, not off `m`: two blocks of the same board become ONE payload
        // material, and taking only the canonical block's flags dropped a mark set on the other.
        // Only when marked: an omitted flag reads as false on the API and keeps the payload — and
        // the staleness signature built from it — identical to before this feature for every quote
        // that levels nothing.
        ...(marks.get(m.uid)?.applyPriceLevel ? { applyPriceLevel: true } : {}),
        ...(marks.get(m.uid)?.wholeBoard ? { wholeBoard: true } : {}),
        // Read off `m`, not off the merged marks: it is part of the canonical key, so every
        // block in this group already carries the same value.
        ...(m.skipTrim ? { skipTrim: true } : {}),
      }
      // Only carry fillOrder when the board actually anchors a pool of retazos.
      mappedMaterials.push(retazos.length ? { ...base, fillOrder: m.fillOrder ?? 'auto' } : base)
      for (const o of retazos) pooledOffcuts.push(offcutInput(o, o.uid, m.uid))
      continue
    }

    // `isMaterialValid` guarantees a retazo when there is no board.
    const [anchor, ...rest] = retazos
    if (!anchor) continue
    // Only the anchor carries the flag: the API reads it off the pool's anchor and coerces it
    // away on a pooled material, since one setting already covers the whole pool.
    mappedMaterials.push({
      ...offcutInput(anchor, m.uid),
      ...(m.skipTrim ? { skipTrim: true } : {}),
    })
    for (const o of rest) pooledOffcuts.push(offcutInput(o, o.uid, m.uid))
  }

  const validReqs = requirements.filter((r) => isRequirementValid(r, validUids))

  const mappedReqs: RequirementInput[] = validReqs.map((r) => {
    const sides = selectedSides(r.edgeBanding)
    const pid = Number(r.edgeBanding.productId) || undefined
    const edgeBanding = sides.length ? { sides, ...(pid ? { productId: pid } : {}) } : undefined
    // Only when there is one, in L1-L2-C1-C2 order: a piece without keeps the payload — and the
    // staleness signature built from it — exactly what it was before the column existed.
    const specialEdges = sortBySide(r.specialEdges ?? [])
      .map((e) => ({ side: e.side, productId: Number(e.productId) }))
      .filter((e) => e.productId > 0)
    // Only what the piece has: a missing key is "no such work". An old code the catalog reads leaves
    // its field for the list, where it bills; one it does not stays where the order printed it.
    const works = rowWorks(r, services)
    const moved = works.filter((w) => typeof w.key === 'number' || w.serviceId)
    const work: PieceWorkInput[] = moved.map((w) => ({
      text: w.text,
      ...(w.serviceId ? { serviceId: Number(w.serviceId) } : {}),
      ...(w.units !== 1 ? { units: w.units } : {}),
    }))
    const kept: Pick<RequirementInput, OldWorkField> = Object.fromEntries(
      works.filter((w) => !moved.includes(w)).map((w) => [w.key, w.text]),
    )
    const assemblyCode = (r.assemblyCode ?? '').trim()
    return {
      materialKey: canonicalKey.get(r.materialUid) ?? r.materialUid,
      height: Number(r.height),
      width: Number(r.width),
      quantity: Number(r.quantity),
      // The editor has no priority column any more: the seller never ranked a piece and the
      // number rode along at 0. It still ships because the schema demands it
      // (`Requirement.priority` is a required NonNegativeInt), and a constant 0 is inert — the
      // packer leads every comparator with `-priority`, so with no spread between pieces the
      // term decides nothing and height/area orders them, exactly as before.
      priority: 0,
      label: r.label.trim() || undefined,
      canRotate: r.canRotate,
      // Only when the seller turned it off: on is the API's default, so every other piece ships —
      // and signs the staleness check — exactly as it did before the column existed.
      ...(r.hardEdgeCut === false ? { hardEdgeCut: false } : {}),
      ...(edgeBanding ? { edgeBanding } : {}),
      ...(specialEdges.length ? { specialEdges } : {}),
      ...(work.length ? { work } : {}),
      ...kept,
      ...(assemblyCode ? { assemblyCode } : {}),
      // Only on a layer of an assembly: off is the API's default, so every other piece ships — and
      // signs the staleness check — exactly as it did before the column existed.
      ...(r.assemblyAllowance && assemblyCode ? { assemblyAllowance: true } : {}),
    }
  })

  const usedUids = new Set(mappedReqs.map((r) => r.materialKey))
  const materialsUsed = mappedMaterials.filter((m) => usedUids.has(m.key))
  // Keep a pooled retazo when the group it hangs off is actually used.
  const offcutsUsed = pooledOffcuts.filter((o) => o.poolKey != null && usedUids.has(o.poolKey))

  return {
    materials: [...materialsUsed, ...offcutsUsed],
    requirements: mappedReqs,
    validCount: mappedReqs.length,
  }
}

// --- Edge banding notation (business domain) ---
// L = the two sides along the piece's LONGER measure, C = the two along the shorter one
// (`shared/utils/specialEdges.ts` `longSides`). The sides themselves are physical: `left`/`right`
// run along the height, `top`/`bottom` along the width. So the notation needs the piece's measures:
// on 600×300 a `1L` is `left`, on 300×600 it is `top`. Without them (a row with no measures yet),
// `left`/`right` are the L, as on a square piece.

export const CANTO_NOTATIONS = ['—', '1L', '2L', '1C', '2C', '1L1C', '1L2C', '2L1C', '4L'] as const
export type CantoNotation = (typeof CANTO_NOTATIONS)[number]

// Each notation on a piece whose height is the longer measure; `sidesFromNotation` moves it to the
// other pair when the width is.
const NOTATION_TO_SIDES: Record<CantoNotation, Record<EdgeSide, boolean>> = {
  '—': { top: false, bottom: false, left: false, right: false },
  '1L': { top: false, bottom: false, left: true, right: false },
  '2L': { top: false, bottom: false, left: true, right: true },
  '1C': { top: true, bottom: false, left: false, right: false },
  '2C': { top: true, bottom: true, left: false, right: false },
  '1L1C': { top: true, bottom: false, left: true, right: false },
  '1L2C': { top: true, bottom: true, left: true, right: false },
  '2L1C': { top: true, bottom: false, left: true, right: true },
  '4L': { top: true, bottom: true, left: true, right: true },
}

export function notationFromSides(
  sides: Record<EdgeSide, boolean>,
  m?: PieceMeasures | null,
): CantoNotation {
  const long = longSides(m)
  const banded = (Object.keys(sides) as EdgeSide[]).filter((s) => sides[s])
  const l = banded.filter((s) => long.includes(s)).length
  const c = banded.length - l
  if (l === 0 && c === 0) return '—'
  if (l === 2 && c === 2) return '4L'
  let key = ''
  if (l > 0) key += `${l}L`
  if (c > 0) key += `${c}C`
  return (key as CantoNotation) ?? '—'
}

// The sides a notation names on a piece of these measures. Always a fresh record: each piece owns
// its sides.
export function sidesFromNotation(n: string, m?: PieceMeasures | null): Record<EdgeSide, boolean> {
  const byHeight = NOTATION_TO_SIDES[n as CantoNotation] ?? NOTATION_TO_SIDES['—']
  return widthIsLonger(m) ? transposeSides(byHeight) : { ...byHeight }
}

// The same sides on the other pair (`OTHER_PAIR`).
export const transposeSides = (sides: Record<EdgeSide, boolean>): Record<EdgeSide, boolean> => ({
  top: sides.left,
  bottom: sides.right,
  left: sides.top,
  right: sides.bottom,
})

// A row's Canto and special edges moved to the other pair: what keeps them saying what the seller
// typed when the row's longer measure changes.
export const transposeBanding = (r: RequirementForm): RequirementForm => ({
  ...r,
  edgeBanding: { ...r.edgeBanding, sides: transposeSides(r.edgeBanding.sides) },
  ...(r.specialEdges?.length
    ? { specialEdges: sortBySide(r.specialEdges.map((e) => ({ ...e, side: OTHER_PAIR[e.side] }))) }
    : {}),
})

// A row with one of its measures set. When the edit turns the other measure into the longer one, its
// banding moves to the other pair (`transposeBanding`) so its notation stays the one the seller
// typed: `2L` on 600×300 is `left`+`right`, and still `2L` — `top`+`bottom` — once it reads 300×600.
export const withMeasure = (
  r: RequirementForm,
  field: 'height' | 'width',
  value: RequirementForm['height'],
): RequirementForm => {
  const next = { ...r, [field]: value }
  return widthIsLonger(r) === widthIsLonger(next) ? next : transposeBanding(next)
}

// Saved form state (an autosave, a draft, a project) says it reads `L` off the longer measure with
// this mark. Without it, it was saved before: its rows' sides were picked as if the height were
// always the longer measure.
export const EDGE_NOTATION_BY_LENGTH = 'byLength' as const

// The rows of saved form state as this editor reads them: on one saved before the mark, each row
// whose width is the longer measure moves its banding to the other pair, so it keeps the notation
// the seller typed and saw. The API did the same to the saved quotes (its migration 022).
export const requirementsByLength = (
  rows: RequirementForm[],
  edgeNotation?: string | null,
): RequirementForm[] =>
  edgeNotation === EDGE_NOTATION_BY_LENGTH
    ? rows
    : rows.map((r) => (widthIsLonger(r) ? transposeBanding(r) : r))

// `src`'s banding as `r` would write it: the same sides when the two pieces have the same longer
// measure, the other pair when not — a `1L` copied onto a piece of the other shape stays a `1L`.
export const bandingFor = <T extends { side: EdgeSide }>(
  src: PieceMeasures,
  r: PieceMeasures,
  sides: Record<EdgeSide, boolean>,
  special: T[] = [],
): { sides: Record<EdgeSide, boolean>; special: T[] } =>
  widthIsLonger(src) === widthIsLonger(r)
    ? { sides: { ...sides }, special: [...special] }
    : {
        sides: transposeSides(sides),
        special: sortBySide(special.map((e) => ({ ...e, side: OTHER_PAIR[e.side] }))),
      }

export const CANTO_NOTATION_RE = /^(?:4[Ll]|[12][Ll](?:[12][Cc])?|[12][Cc])$/

// --- Edge banding type (canto suave/duro) ---
// Canonical values match the backend/product catalog ('Soft'/'Hard'). CS = canto suave,
// CD = canto duro — the abbreviations used in the quick-entry notation and PDFs.
export type BandType = 'Soft' | 'Hard'

export const BAND_TYPES: { value: BandType; label: string; abbr: string }[] = [
  { value: 'Soft', label: 'Suave', abbr: 'CS' },
  { value: 'Hard', label: 'Duro', abbr: 'CD' },
]

export const CS_CD_TO_BANDTYPE: Record<string, BandType> = { CS: 'Soft', CD: 'Hard' }
export const BANDTYPE_ABBR: Record<BandType, string> = { Soft: 'CS', Hard: 'CD' }
export const BANDTYPE_LABEL: Record<BandType, string> = { Soft: 'Suave', Hard: 'Duro' }

// A tapacanto covers a board's edge only if it is WIDER than the board is thick — the overhang
// is what the trimmer shaves off. Mirrors edge_width_fits_board in the backend's
// src/modules/products/service.py (EDGE_WIDTH_MIN/MAX_OVERHANG_MM) — keep both in sync.
//
// This used to be a map of one exact width per thickness ({ 15: 19, 36: 40 }), which held while
// the catalog was seed data. The vendor stocks the same design in several widths (18/19/20/22 for
// a 15mm board, 40/45 for a 36mm one), so an exact width hid most of them and left whole designs
// with nothing at all.
export const EDGE_WIDTH_MIN_OVERHANG_MM = 1
export const EDGE_WIDTH_MAX_OVERHANG_MM = 10

// Whether a tapacanto of this width covers a board of this thickness. Read from the board's
// thickness rather than from its coordinated list, because that list is empty when the board has
// no `family` loaded and the rule still applies. Unknown thickness (non-catalog material) accepts
// everything, so the caller shows the whole catalog instead of an empty table.
export const edgeWidthFitsBoard = (thickness: number | undefined, width?: number): boolean => {
  if (thickness == null || width == null) return true
  const overhang = width - thickness
  return overhang >= EDGE_WIDTH_MIN_OVERHANG_MM && overhang <= EDGE_WIDTH_MAX_OVERHANG_MM
}

// A trailing quick-entry token declaring the band type (e.g. "…2L1C CS").
export const BAND_TYPE_TOKEN_RE = /^C[SD]$/i

// Picks the coordinated tapacanto for a band type. `coord` is the board's coordinated list, which
// the backend sorts by width asc (then by the tape's own thickness), so the first match is the
// narrowest tape that covers the edge — the one the shop actually uses. A design stocked in more
// than one width keeps its wider options behind it in the dropdown.
export const inferBandingProductId = (
  coord: EdgeBandingProduct[],
  bandType: BandType | '' | undefined,
): string => {
  const pool = bandType ? coord.filter((p) => p.attributes.bandType === bandType) : coord
  return pool[0] ? String(pool[0].id) : ''
}

// The band type to display for a piece: the explicit choice, or (fallback) the one derived from
// the assigned tapacanto product. Lets the "Tipo" column show the right value for quotes loaded
// with a productId but no explicit bandType, without a hydration step.
export const displayedBandType = (
  eb: EdgeBandingForm,
  byId: Map<string, EdgeBandingProduct>,
): '' | BandType =>
  eb.bandType || ((byId.get(eb.productId)?.attributes.bandType as BandType | undefined) ?? '')
