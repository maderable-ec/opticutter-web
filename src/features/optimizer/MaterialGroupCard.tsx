import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { CBadge, CButton, CFormCheck, CFormInput, CInputGroup } from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import type { BoardProduct, EdgeBandingProduct } from 'src/features/products/types'
import type { ModalContainer, PoolFillOrder } from './types'
import type { BandType, MaterialForm, RequirementForm } from './optimizerForm'
import {
  BAND_TYPE_TOKEN_RE,
  CANTO_NOTATION_RE,
  CS_CD_TO_BANDTYPE,
  emptyRequirement,
  hasEdgeBanding,
  inferBandingProductId,
  isRequirementEmpty,
  materialLabel,
  sidesFromNotation,
  validOffcuts,
} from './optimizerForm'
import type { PiecesEditor } from './usePiecesEditor'
import { useBoardEdgeBandings, useCutRules } from './useOptimizer'
import PieceRowsTable from './PieceRowsTable'
import PiecesMobileList from './PiecesMobileList'
import { anyHardCut, bandingLookup } from './pieceFields'
import { anyAssembly, assemblyRowCuts } from './assemblyRows'
import { reresolveSpecialEdges } from './specialEdges'

// Short forms for the summary line; the modal spells them out in full.
const FILL_ORDER_LABELS: Record<PoolFillOrder, string> = {
  auto: 'automático',
  offcutsFirst: 'retazo primero',
  catalogFirst: 'tablero primero',
}

interface MaterialGroupCardProps {
  material: MaterialForm
  // Color identifying this group at a glance: a bar down the card's left edge plus a matching dot in
  // its header. With several groups stacked, the border alone doesn't say where one ends.
  accent: string
  rows: RequirementForm[]
  startIndex: number
  materialValid: boolean
  collapsed: boolean
  editor: PiecesEditor
  boards: BoardProduct[]
  edgeBandings: EdgeBandingProduct[]
  // Fullscreen portal target for the portaled overlays in this card: the board / tapacanto dropdown
  // menus and the modals opened from inside the pieces table.
  container?: ModalContainer
  // Flat indices matching the search, and the one currently revealed; passed straight to the table.
  matches?: Set<number>
  activeMatch?: number | null
  // Ref callback handing this group to the navigation, which measures it to decide which material
  // the chip strip should mark as current.
  onRegister?: (el: HTMLElement | null) => void
  // Jump to the first half-filled piece of THIS material. Omitted where there is no navigation.
  onGoToIssue?: () => void
  onToggle: () => void
  onRequestDelete: (m: MaterialForm) => void
  onDuplicate: (m: MaterialForm) => void
  // Opens `MaterialModal` on this group: board, retazos and fill order.
  onConfigure: () => void
  // Turns the refilado off for this group — the board AND every retazo in it. The card takes this
  // one narrow toggle rather than a general `onUpdate` on purpose: it is a cutting decision the
  // seller makes while typing the despiece, not stock configuration, so it belongs on the line
  // next to the material instead of two clicks away inside the modal.
  onToggleSkipTrim?: () => void
  // Opens a piece in the phone's edit sheet (`PieceEditSheet`), by flat index. The phone's list and
  // its «+» are the only callers; the grid edits in place.
  onOpenPiece: (flat: number) => void
}

// Quick-entry format: "720x400", "720x400x4", "720x400x4 Label", "720x400x4 Label 1L2C CS".
// Separator: x, X, ×, *. Decimal: dot or comma. Edge notation and optional CS/CD (canto
// suave/duro) go LAST, after the label — CS/CD after the notation (e.g. "…2L1C CS").
const QUICK_REGEX =
  /^(\d+(?:[.,]\d+)?)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)(?:\s*[xX×*]\s*(\d+(?:[.,]\d+)?))?(?:\s+(.+))?$/

const parseQuickEntry = (
  text: string,
): {
  height: number
  width: number
  quantity: number
  label: string
  notation: string | null
  bandType: BandType | null
} | null => {
  const m = text.trim().match(QUICK_REGEX)
  if (!m) return null
  const toNum = (s?: string) => (s ? Number(s.replace(',', '.')) : 0)
  const remaining = (m[4] ?? '').trim()
  let notation: string | null = null
  let bandType: BandType | null = null
  let label = remaining
  if (remaining) {
    const parts = remaining.split(/\s+/)
    // Pop from the end: an optional CS/CD band-type token, then an optional canto notation.
    let last = parts[parts.length - 1]
    if (last && BAND_TYPE_TOKEN_RE.test(last)) {
      bandType = CS_CD_TO_BANDTYPE[last.toUpperCase()] ?? null
      parts.pop()
      last = parts[parts.length - 1]
    }
    if (last && CANTO_NOTATION_RE.test(last)) {
      notation = last.toUpperCase()
      parts.pop()
    }
    // A band type without banded sides is meaningless — drop it.
    if (!notation) bandType = null
    label = parts.join(' ')
  }
  return {
    height: toNum(m[1]),
    width: toNum(m[2]),
    quantity: m[3] ? Math.max(1, Math.round(toNum(m[3]))) : 1,
    label: label.trim(),
    notation,
    bandType,
  }
}

const MaterialGroupCard = ({
  material: m,
  accent,
  rows,
  startIndex,
  materialValid,
  collapsed,
  editor,
  boards,
  edgeBandings,
  container,
  matches,
  activeMatch,
  onRegister,
  onGoToIssue,
  onToggle,
  onRequestDelete,
  onDuplicate,
  onConfigure,
  onToggleSkipTrim,
  onOpenPiece,
}: MaterialGroupCardProps) => {
  const [quickText, setQuickText] = useState('')
  const [quickError, setQuickError] = useState('')

  // Tapacantos coordinated with this group's board (same family + width rule). Empty for
  // non-catalog sources or catalog gaps — the table falls back to the global list.
  const boardId = m.boardId ? String(m.boardId) : undefined
  const { data: boardEdgeBandings = [] } = useBoardEdgeBandings(boardId)

  const invalidCount = rows.filter(
    (r) =>
      !(materialValid && Number(r.height) > 0 && Number(r.width) > 0 && Number(r.quantity) > 0) &&
      !isRequirementEmpty(r),
  ).length

  const board = m.boardId ? boards.find((b) => String(b.id) === String(m.boardId)) : undefined

  // Two rules, both waiting on the board's coordinated list, which loads asynchronously:
  //
  // 1. When the board CHANGES, re-infer the tapacanto for EVERY banded piece from its band type: a
  //    new board invalidates prior tapacanto choices (manual picks included). The change is detected
  //    here and applied once the new list arrives. Crucially it does NOT fire on initial mount, so
  //    loading an existing quote never clobbers its saved tapacantos.
  // 2. Otherwise, only fill the GAPS — pieces that know their sides and type but carry no product.
  //    That is what an import or a paste produces (the file has the canto, not the catalog), and it
  //    is what keeps "Crear cotización" unblocked without touching an assigned tapacanto.
  //    Deliberate trade: picking "— Sin tapacanto —" on a banded row does not stick, it gets the
  //    coordinated one back. That state is already an error the app refuses to quote
  //    (needsBandingProduct paints the row red), so the rule only ever replaces an error with the
  //    sane default — to really drop the banding, clear the Canto column instead.
  const coordinatedKey = boardEdgeBandings.map((p) => p.id).join(',')
  // Counts the gaps rule 2 has to close. As a dependency it goes N→0 and then holds, so the effect
  // settles instead of looping.
  const missingProduct = rows.filter(
    (r) => hasEdgeBanding(r.edgeBanding) && !r.edgeBanding.productId,
  ).length
  const prevBoardId = useRef(boardId)
  const pendingReinfer = useRef(false)
  useEffect(() => {
    if (prevBoardId.current !== boardId) {
      prevBoardId.current = boardId
      pendingReinfer.current = true
    }
    if (!boardId || boardEdgeBandings.length === 0) return
    const reinferAll = pendingReinfer.current
    if (!reinferAll && missingProduct === 0) return
    pendingReinfer.current = false
    editor.updateGroup(m.uid, (r) => {
      if (!hasEdgeBanding(r.edgeBanding)) return r
      if (!reinferAll && r.edgeBanding.productId) return r
      const productId = inferBandingProductId(boardEdgeBandings, r.edgeBanding.bandType)
      if (!productId || productId === r.edgeBanding.productId) return r
      return { ...r, edgeBanding: { ...r.edgeBanding, productId } }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.uid, boardId, coordinatedKey, missingProduct])

  // Cantos especiales on a board change: the seller named a design and a type, so each one keeps
  // them and moves to the width that covers the NEW board (a 36mm board needs a wider tape than the
  // 18mm one did). Never on mount, for the same reason as the rule above — a saved quote keeps its
  // tapes — and never touched by that rule either: the auto re-inference only writes `edgeBanding`.
  const edgeBandingById = useMemo(
    () => new Map(edgeBandings.map((p) => [String(p.id), p])),
    [edgeBandings],
  )
  // The coordinated tapes too, for the phone's list: it reads a piece's band type off its tape.
  const bandingById = useMemo(
    () => bandingLookup(boardEdgeBandings, edgeBandings),
    [boardEdgeBandings, edgeBandings],
  )
  const cutRules = useCutRules()
  const hardCut = useMemo(
    () => anyHardCut(rows, bandingById, cutRules.hardEdgeCutMm),
    [rows, bandingById, cutRules],
  )
  const assembly = useMemo(() => anyAssembly(rows), [rows])
  // The phone's list shows the cut too, and a layer's depends on rows of other materials.
  const cuts = useMemo(
    () => assemblyRowCuts(editor.requirements, bandingById, cutRules),
    [editor.requirements, bandingById, cutRules],
  )
  const prevSpecialBoardId = useRef(boardId)
  useEffect(() => {
    if (prevSpecialBoardId.current === boardId || edgeBandings.length === 0) return
    prevSpecialBoardId.current = boardId
    const thickness = board?.attributes.thickness
    editor.updateGroup(m.uid, (r) => {
      if (!r.specialEdges?.length) return r
      const next = reresolveSpecialEdges(r.specialEdges, edgeBandings, thickness, edgeBandingById)
      const moved = next.some((e, k) => e.productId !== r.specialEdges[k]?.productId)
      return moved ? { ...r, specialEdges: next } : r
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.uid, boardId, edgeBandings.length])

  // Retazos of this same material. Editing them lives in `MaterialModal`; the
  // card only reports them, in one line, so the cut list keeps the screen.
  //
  // The chip counts EVERY row and the summary lists only the usable ones: a
  // retazo missing its thickness would otherwise vanish from both and read as
  // "it didn't save", the same reason the piece table badges incomplete rows
  // instead of hiding them.
  const allOffcuts = m.offcuts ?? []
  const offcuts = validOffcuts(m)
  const incompleteOffcuts = allOffcuts.length - offcuts.length
  const offcutSummary = offcuts
    .map((o) => `${o.height}×${o.width}${Number(o.quantity) > 1 ? ` ×${o.quantity}` : ''}`)
    .join(', ')
  const fillOrderLabel = FILL_ORDER_LABELS[m.fillOrder ?? 'auto']

  // Enter in the line, or its «Agregar» button: on a phone the keyboard's Enter key is easy to miss,
  // and a line whose only way in is a key nobody sees reads as an input that does nothing.
  const submitQuickEntry = () => {
    if (!quickText.trim()) return
    const parsed = parseQuickEntry(quickText)
    if (!parsed) {
      setQuickError('Formato: 720×400 o 720×400×4 Etiqueta 1L2C CS')
      return
    }
    const req = emptyRequirement(m.uid)
    req.height = parsed.height
    req.width = parsed.width
    req.quantity = parsed.quantity
    req.label = parsed.label
    if (parsed.notation) {
      const lastEb = rows[rows.length - 1]?.edgeBanding
      const bandType: '' | BandType = parsed.bandType ?? lastEb?.bandType ?? ''
      const productId =
        inferBandingProductId(boardEdgeBandings, bandType) || lastEb?.productId || ''
      req.edgeBanding = {
        productId,
        // `L` is the pair along the piece's longer measure: on 300×600 a `1L` is `top`.
        sides: sidesFromNotation(parsed.notation, parsed),
        bandType,
      }
    }
    editor.addMany([req], false)
    setQuickText('')
    setQuickError('')
  }

  const handleQuickEntry = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    submitQuickEntry()
  }

  const title = materialLabel(m, boards)

  return (
    // `data-material-uid` marks the GROUP, not the header below: the header is sticky, so once the
    // pane is scrolled past this material it has un-stuck and is resting on the group's bottom edge.
    // Scrolling to it from below therefore landed on the material's LAST row instead of its first.
    <div
      ref={onRegister}
      className="material-group mb-3"
      data-material-uid={m.uid}
      style={{ '--group-accent': accent } as CSSProperties}
    >
      {/* The one line that stays pinned while the group scrolls. The accent spine down the left is
          the parent's border and scrolls away with it, which is why the identity is repeated here as
          a dot — and why the name is text at last, instead of the label of a select. Its height is
          fixed (`--pieces-group-header-h`) because the table's own sticky header parks right under
          it and needs a constant offset. */}
      <div className="material-group__head d-flex align-items-center gap-2">
        <CButton
          size="sm"
          color="secondary"
          variant="ghost"
          type="button"
          className="px-1"
          title={collapsed ? 'Expandir piezas' : 'Plegar piezas'}
          aria-label={collapsed ? 'Expandir piezas' : 'Plegar piezas'}
          aria-expanded={!collapsed}
          onClick={onToggle}
        >
          <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} />
        </CButton>

        {/* ONE door, and it is the material itself: the identity IS the control, so reaching the
            board is done by touching the board's name rather than by finding a button parked at the
            far end of the line, among the actions on the GROUP (duplicate, delete). The chevron and
            those two stay outside it — folding and deleting are not configuring.

            The retazo count rides in here rather than only in the summary line below, which the
            body hides when the group is folded: this way a folded group still says it carries
            retazos, and still opens. */}
        {materialValid ? (
          <>
            <button
              type="button"
              className="material-identity"
              title="Tablero y retazos de este grupo"
              onClick={onConfigure}
            >
              <span className="material-dot" />
              {/* Truncated on the pinned line from `md`; on a phone it wraps, because «MELAMINA…»
                  cut after three letters named nothing (`.material-identity__name`). */}
              <span className="fw-semibold material-identity__name">{title}</span>
              {allOffcuts.length > 0 && (
                <span className="small text-body-secondary text-nowrap">
                  · {allOffcuts.length === 1 ? '1 retazo' : `${allOffcuts.length} retazos`}
                </span>
              )}
              <Icon name="edit" size="sm" className="material-identity__pencil" />
            </button>

            {/* Sibling of the identity, never inside it: that is a <button>, and a nested input
                would be invalid HTML and would open the modal on every click. It sits here, on the
                line the seller is already typing on, because whether the shop squares this board is
                a decision about THIS cut list — and unlike the marks in Costos it re-runs the
                search, so it belongs next to the pieces it changes. */}
            {onToggleSkipTrim && (
              <div
                className="material-skip-trim flex-shrink-0"
                title="Cortar este material y sus retazos sin refilar los bordes. Cambia el plan de corte."
              >
                <CFormCheck
                  id={`skip-trim-${m.uid}`}
                  className="mb-0"
                  checked={!!m.skipTrim}
                  onChange={onToggleSkipTrim}
                  aria-label="Cortar sin refilar"
                  label={<span className="small text-nowrap">Sin refilar</span>}
                />
              </div>
            )}
          </>
        ) : (
          <>
            {/* An imported group carries the CSV text that created it, which is the only thing
                naming which material of the file this is. Keep it beside the call to action; a
                group with nothing at all has no name to show and gets the button alone. */}
            {m.label.trim() && (
              <>
                <span className="material-dot" />
                <span className="text-body-secondary text-truncate" title={m.label}>
                  {m.label}
                </span>
              </>
            )}
            <CButton size="sm" color="primary" type="button" onClick={onConfigure}>
              <Icon name="board" className="d-md-none" />
              <span className="d-none d-md-inline">Definir material</span>
            </CButton>
          </>
        )}

        <div className="material-group__actions ms-auto d-flex align-items-center gap-2">
          <span className="small text-body-secondary text-nowrap">
            <strong className="text-body">{rows.length}</strong> piezas
          </span>
          {invalidCount > 0 &&
            (onGoToIssue ? (
              <CBadge
                as="button"
                type="button"
                color="danger"
                className="border-0"
                title="Ir a la primera pieza incompleta de este material"
                onClick={onGoToIssue}
              >
                {invalidCount === 1 ? '1 incompleta' : `${invalidCount} incompletas`}
              </CBadge>
            ) : (
              <CBadge color="danger" title="Piezas con datos incompletos">
                {invalidCount === 1 ? '1 incompleta' : `${invalidCount} incompletas`}
              </CBadge>
            ))}
          <CButton
            size="sm"
            variant="ghost"
            color="secondary"
            type="button"
            title="Duplicar material y sus piezas"
            onClick={() => onDuplicate(m)}
          >
            <Icon name="copy" />
          </CButton>
          <CButton
            size="sm"
            variant="ghost"
            color="danger"
            type="button"
            title="Eliminar material"
            onClick={() => onRequestDelete(m)}
          >
            <Icon name="delete" />
          </CButton>
        </div>
      </div>

      {!collapsed && (
        <div>
          {/* The retazos, in one line instead of the ~140px of inputs they used
              to occupy here. Reading is the common act; editing is not — and
              editing has exactly one door, the header's identity button, rather
              than a second one that appears and disappears with the retazos.
              This line carries the SIZES; the count lives up in that button, so
              a folded group does not lose it. */}
          {allOffcuts.length > 0 && (
            <div className="d-flex align-items-center gap-2 flex-wrap small text-body-secondary mb-2">
              {/* Named, not just measured: the COUNT moved up into the identity button, and without
                  a word here the line opened on bare dimensions that could be read as the board's. */}
              <span className="fw-semibold text-body">Retazos</span>
              <span>{offcutSummary}</span>
              {m.boardId && <span>· llenado {fillOrderLabel}</span>}
              {!m.boardId && <span>· sin tablero de catálogo</span>}
              {incompleteOffcuts > 0 && (
                <CBadge color="danger">
                  {incompleteOffcuts === 1
                    ? '1 sin completar'
                    : `${incompleteOffcuts} sin completar`}
                </CBadge>
              )}
            </div>
          )}
          {/* Only while some piece of the group carries a hard tape: the ✂ under its measure is the
              cut, and this says once why, so nobody takes the millimetre off by hand. Inside the
              group and not above the pane, which has a fixed height the alerts would push off. */}
          {hardCut && (
            <div className="small text-body-secondary mb-2">
              <span className="text-tech">✂</span> Escribe la medida final. Donde hay canto duro el
              corte se descuenta solo: {cutRules.hardEdgeCutMm} mm por lado.
            </div>
          )}
          {/* Same for an assembly: each layer is a row with the same Ens code, and the allowance
              the shop squares off is added here, never typed. */}
          {assembly && (
            <div className="small text-body-secondary mb-2">
              <span className="text-tech">✂</span> Ensamble: cada capa es una fila con el mismo
              código en Taller. Se corta {cutRules.assemblyAllowanceMm} mm más por medida para
              rectificar; el cliente ve la medida final.
            </div>
          )}
          {/* The grid is for typing a despiece, the list for reading one on a phone and correcting it
              in a sheet. Both are mounted and the breakpoint picks. */}
          <div className="d-none d-md-block">
            <PieceRowsTable
              materialUid={m.uid}
              rows={rows}
              startIndex={startIndex}
              materialValid={materialValid}
              editor={editor}
              edgeBandings={edgeBandings}
              boardEdgeBandings={boardEdgeBandings}
              boardThickness={board?.attributes.thickness}
              container={container}
              matches={matches}
              activeMatch={activeMatch}
            />
          </div>
          <div className="d-md-none">
            <PiecesMobileList
              rows={rows}
              startIndex={startIndex}
              materialValid={materialValid}
              byId={bandingById}
              cuts={cuts}
              matches={matches}
              activeMatch={activeMatch}
              onOpen={onOpenPiece}
            />
          </div>
          <div className="quick-entry">
            {/* Icon-only: the line beside it is the main way in, and Enter on the last row of the
                grid does the same. On a laptop it adds an empty row and puts the caret in it; on a
                phone, where there is no row to type in, it opens the new piece in the sheet. */}
            <CButton
              size="sm"
              color="primary"
              variant="outline"
              type="button"
              className="d-none d-md-inline-flex"
              title="Agregar pieza vacía"
              aria-label="Agregar pieza vacía"
              onClick={() => editor.addTo(m.uid)}
            >
              <Icon name="add" />
            </CButton>
            {/* With its word on a phone, and under the line (`.quick-entry` reorders it): there is
                room for the word, and beside the line it cut the format hint in the placeholder. */}
            <CButton
              size="sm"
              color="primary"
              variant="ghost"
              type="button"
              className="quick-entry__new d-md-none"
              onClick={() => {
                // `addTo` appends at the end of this group, which is where the next flat index is.
                editor.addTo(m.uid)
                onOpenPiece(startIndex + rows.length)
              }}
            >
              <Icon name="add" className="me-1" />
              Nueva pieza
            </CButton>
            <CInputGroup size="sm" className="quick-entry__line">
              <CFormInput
                value={quickText}
                onChange={(e) => {
                  setQuickText(e.target.value)
                  setQuickError('')
                }}
                onKeyDown={handleQuickEntry}
                enterKeyHint="done"
                aria-label="Entrada rápida: medidas, cantidad, etiqueta y canto"
                placeholder="720×400×4 Etiqueta 1L2C CS"
                invalid={!!quickError}
              />
              <CButton
                color="primary"
                variant="outline"
                type="button"
                title="Agregar la pieza escrita (Enter)"
                onClick={submitQuickEntry}
              >
                Agregar
              </CButton>
            </CInputGroup>
            {quickError && <small className="text-danger w-100">{quickError}</small>}
          </div>
        </div>
      )}
    </div>
  )
}

export default MaterialGroupCard
