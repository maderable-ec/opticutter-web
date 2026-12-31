import { useId, useRef } from 'react'
import {
  CButton,
  CFormCheck,
  CFormLabel,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'

import type { EdgeBandingProduct } from 'src/features/products/types'
import { Modal, ModalTitle } from 'src/shared/components/Modal'
import SearchableSelect from 'src/shared/components/SearchableSelect'
import { drawnEdge, type DrawnEdge } from 'src/shared/utils/specialEdges'
import type { RequirementForm } from './optimizerForm'
import { displayedBandType, selectedSides } from './optimizerForm'
import {
  CANTO_CHOICE,
  hasHardCut,
  sideChoice,
  sideOptions,
  tapeShortName,
  withSideChoice,
} from './pieceFields'
import SpecialEdgeInput from './SpecialEdgeInput'
import type { EdgeSide, ModalContainer } from './types'

interface EdgesAssistantProps {
  req: RequirementForm
  pieceLabel: string
  // The active catalogue, the board's coordinated tapes, and every tape a row may name.
  catalog: EdgeBandingProduct[]
  boardEdgeBandings: EdgeBandingProduct[]
  byId: Map<string, EdgeBandingProduct>
  // Tapes already used in the despiece, offered first.
  inUse: string[]
  thickness?: number
  // The setting's millimetres (`CutRules.hardEdgeCutMm`), named by the «✂ CD» tick.
  hardMm: number
  // What was typed on the grid's cell to open this, already in the notation box.
  initialText?: string
  container?: ModalContainer
  // Straight to the editor, field by field, like a keystroke in the grid: there is nothing to save.
  onChange: (next: RequirementForm) => void
  onClose: () => void
}

const EDGES: DrawnEdge[] = ['north', 'south', 'west', 'east']
// The long sides are always the ones across (`drawnEdge`), so the names never change with the piece.
const NAME: Record<DrawnEdge, string> = {
  north: 'Largo de arriba',
  south: 'Largo de abajo',
  west: 'Corto izquierdo',
  east: 'Corto derecho',
}
const LETTER: Record<DrawnEdge, string> = { north: 'L', south: 'L', west: 'C', east: 'C' }
// The drawing's rectangle, and where each side runs and is named.
const BOX = { x: 46, y: 26, w: 208, h: 100 }
const LINE: Record<DrawnEdge, { x1: number; y1: number; x2: number; y2: number }> = {
  north: { x1: BOX.x, y1: BOX.y, x2: BOX.x + BOX.w, y2: BOX.y },
  south: { x1: BOX.x, y1: BOX.y + BOX.h, x2: BOX.x + BOX.w, y2: BOX.y + BOX.h },
  west: { x1: BOX.x, y1: BOX.y, x2: BOX.x, y2: BOX.y + BOX.h },
  east: { x1: BOX.x + BOX.w, y1: BOX.y, x2: BOX.x + BOX.w, y2: BOX.y + BOX.h },
}
const NAME_AT: Record<DrawnEdge, { x: number; y: number }> = {
  north: { x: BOX.x + BOX.w / 2, y: 16 },
  south: { x: BOX.x + BOX.w / 2, y: BOX.y + BOX.h + 18 },
  west: { x: 22, y: BOX.y + BOX.h / 2 + 4 },
  east: { x: BOX.x + BOX.w + 24, y: BOX.y + BOX.h / 2 + 4 },
}

// The piece's edges one side at a time: what each one carries (nothing, the Canto's tape, or one of its
// own), beside a drawing that shows it. It is where the cantos especiales and the «✂ CD» live since
// the grid stopped spending two columns on what 1 row in 100 uses; the common case (sides, CS/CD and
// tape of the Canto) stays one click away in the cell. The drawing lies as the row's thumbnail does
// (`drawnEdge`), and tapping a side opens its list.
const EdgesAssistant = ({
  req,
  pieceLabel,
  catalog,
  boardEdgeBandings,
  byId,
  inUse,
  thickness,
  hardMm,
  initialText,
  container,
  onChange,
  onClose,
}: EdgesAssistantProps) => {
  const id = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLInputElement>(null)
  const sideAt = (edge: DrawnEdge): EdgeSide =>
    (['left', 'right', 'top', 'bottom'] as const).find((s) => drawnEdge(s, req) === edge) ?? 'left'
  // `left`/`right` run along the height, `top`/`bottom` along the width.
  const lengthOf = (side: EdgeSide) =>
    Number(side === 'left' || side === 'right' ? req.height : req.width) || null

  const own = byId.get(String(req.edgeBanding.productId))
  const tapeOf = (choice: string) => (choice === CANTO_CHOICE ? own : byId.get(choice))
  // Once this click is over: an open list closes on any click outside it, this one included.
  const openList = (edge: DrawnEdge) =>
    setTimeout(() =>
      listRef.current?.querySelector<HTMLElement>(`[data-edge="${edge}"] button`)?.click(),
    )

  const hardCutApplies = hasHardCut(req, byId, hardMm)

  return (
    <Modal
      visible
      onClose={onClose}
      size="lg"
      alignment="center"
      container={container}
      // The dialog takes the focus when it opens; opened by typing on the cell, the box has the rest.
      onFocus={(e) => {
        if (initialText && e.target === e.currentTarget) textRef.current?.focus()
      }}
    >
      <CModalHeader>
        <ModalTitle>Cantos por lado · {pieceLabel}</ModalTitle>
      </CModalHeader>
      <CModalBody>
        <div className="edges-assistant">
          {/* A shortcut for the mouse and the finger; the lists beside it are the real controls. */}
          <svg viewBox="0 0 300 152" className="edges-assistant__piece" aria-hidden="true">
            <rect
              x={BOX.x}
              y={BOX.y}
              width={BOX.w}
              height={BOX.h}
              className="edges-assistant__body"
            />
            {EDGES.map((edge) => {
              const side = sideAt(edge)
              const choice = sideChoice(req, side)
              const tape = tapeOf(choice)
              const kind = !choice ? 'bare' : choice === CANTO_CHOICE ? 'canto' : 'special'
              return (
                <g key={edge} className="edges-assistant__side" onClick={() => openList(edge)}>
                  <line {...LINE[edge]} className={`edges-assistant__line is-${kind}`} />
                  <line {...LINE[edge]} className="edges-assistant__hit" />
                  <text {...NAME_AT[edge]} textAnchor="middle">
                    {tape ? tapeShortName(tape) : choice ? '?' : LETTER[edge]}
                  </text>
                </g>
              )
            })}
          </svg>

          <div ref={listRef} className="edges-assistant__sides">
            {EDGES.map((edge) => {
              const side = sideAt(edge)
              const mm = lengthOf(side)
              return (
                <div key={edge} data-edge={edge} className="edges-assistant__row">
                  <span className="small">
                    {NAME[edge]}
                    {mm && <span className="text-body-secondary"> · {mm} mm</span>}
                  </span>
                  <SearchableSelect
                    value={sideChoice(req, side)}
                    options={sideOptions(req, side, catalog, thickness, byId, inUse)}
                    ariaLabel={`Canto del lado ${NAME[edge].toLowerCase()}`}
                    searchPlaceholder="Buscar por nombre, alias o código…"
                    emptyText="Sin tapacantos que coincidan"
                    onChange={(choice) =>
                      onChange(withSideChoice(req, side, choice, boardEdgeBandings))
                    }
                    container={container}
                  />
                </div>
              )
            })}
          </div>
        </div>

        <CFormLabel htmlFor={`${id}-text`} className="mt-3">
          O escribe un canto especial
        </CFormLabel>
        <SpecialEdgeInput
          id={`${id}-text`}
          ref={textRef}
          value={req.specialEdges ?? []}
          onChange={(specialEdges) => onChange({ ...req, specialEdges })}
          catalog={catalog}
          thickness={thickness}
          inheritedBandType={displayedBandType(req.edgeBanding, byId)}
          autoSides={selectedSides(req.edgeBanding)}
          measures={req}
          initialText={initialText}
        />
        <div className="form-text">
          Como el Canto: 2L CS BLN, o 1L BLN para usar el tipo de la pieza. Se suma en los lados
          libres.
        </div>

        <CFormCheck
          className="mt-3"
          id={`${id}-hard`}
          label={
            hardCutApplies
              ? `✂ CD: cortar ${hardMm} mm menos por lado con canto duro`
              : '✂ CD: sin canto duro, se corta a la medida final'
          }
          checked={!hardCutApplies || req.hardEdgeCut !== false}
          disabled={!hardCutApplies}
          onChange={(e) => onChange({ ...req, hardEdgeCut: e.target.checked })}
        />
      </CModalBody>
      <CModalFooter>
        <CButton color="primary" type="button" onClick={onClose}>
          Listo
        </CButton>
      </CModalFooter>
    </Modal>
  )
}

export default EdgesAssistant
