import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { CButton, CButtonGroup, CFormSelect } from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import CantoPreview from 'src/shared/components/CantoPreview'
import HoverTip from 'src/shared/components/HoverTip'
import SearchableSelect from 'src/shared/components/SearchableSelect'
import type { EdgeBandingProduct } from 'src/features/products/types'
import { sidesDescription } from 'src/shared/utils/specialEdges'
import type { RequirementForm } from './optimizerForm'
import {
  BAND_TYPES,
  displayedBandType,
  needsBandingProduct,
  notationFromSides,
} from './optimizerForm'
import {
  cantoOptions,
  hasHardCut,
  tapacantoOptions,
  tapeShortName,
  withBandTypeToggle,
  withBandingProduct,
  withCanto,
} from './pieceFields'
import { cantoLimit, specialEdgeFits, specialEdgeTags, specialSidesOf } from './specialEdges'
import type { ModalContainer } from './types'
import type { FillableField } from './usePiecesEditor'

// The grid's columns this one cell holds. They stay columns for the keyboard, the drag handle and the
// copied cell (`COL_FIELDS`): only the `<td>` is shared.
export const EDGE_COLS = {
  edgeBandingSides: 4,
  edgeBandingBandType: 5,
  edgeBandingProductId: 6,
  specialEdges: 7,
} as const satisfies Partial<Record<FillableField, number>>
type EdgeField = keyof typeof EDGE_COLS

interface EdgesCellProps {
  req: RequirementForm
  // The piece's number, for the accessible names; and its row in the grid.
  number: number
  row: number
  boardEdgeBandings: EdgeBandingProduct[]
  edgeBandings: EdgeBandingProduct[]
  byId: Map<string, EdgeBandingProduct>
  inUse: string[]
  thickness?: number
  hardMm: number
  container?: ModalContainer
  // The grid's own state on one of the four columns: its range and copied outline, and its handle.
  regionStyle: (field: EdgeField, col: number) => CSSProperties
  renderHandle: (col: number) => ReactNode
  onFocusCol: (col: number) => void
  onNavigate: (e: KeyboardEvent<HTMLElement>, col: number) => void
  onChange: (next: RequirementForm) => void
  // Opens the whole catalogue for the Canto's tape, and the assistant, with what was typed on it.
  onPickTape: () => void
  onAssist: (text?: string) => void
}

// The «Cantos» cell. What every banded piece needs is on screen and one click away — the sides, CS/CD
// and the tape, by the alias the shop knows it by — and what 1 row in 100 has shows only there: a tag
// per canto especial, and «sin ✂ CD» on a piece cut at its final size. Both open the assistant, as
// «+» does. It was five columns, 600px of them past the edge of a 1280 laptop.
const EdgesCell = ({
  req,
  number,
  row,
  boardEdgeBandings,
  edgeBandings,
  byId,
  inUse,
  thickness,
  hardMm,
  container,
  regionStyle,
  renderHandle,
  onFocusCol,
  onNavigate,
  onChange,
  onPickTape,
  onAssist,
}: EdgesCellProps) => {
  const special = req.specialEdges ?? []
  const notation = notationFromSides(req.edgeBanding.sides, req)
  const bandType = displayedBandType(req.edgeBanding, byId)
  const banded = notation !== '—'
  // Sides with no tape picked: valid to optimize, invalid to quote.
  const missing = needsBandingProduct(req)
  const tape = byId.get(String(req.edgeBanding.productId))
  const region = (field: EdgeField) => ({
    'data-copy-field': field,
    className: 'edges-cell__region',
    style: regionStyle(field, EDGE_COLS[field]),
    onFocus: () => onFocusCol(EDGE_COLS[field]),
  })
  const grid = (field: EdgeField) => ({
    'data-row': row,
    'data-col': EDGE_COLS[field],
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => onNavigate(e, EDGE_COLS[field]),
  })

  return (
    <div className="edges-cell">
      <div {...region('edgeBandingSides')}>
        <CantoPreview
          sides={req.edgeBanding.sides}
          special={specialSidesOf(special)}
          measures={req}
        />
        {/* A Canto that would share a side with a canto especial is listed but off, saying why: the
            special edges add to it (`cantoOptions`). */}
        <CFormSelect
          size="sm"
          className="edges-cell__sides"
          value={notation}
          title={cantoLimit(special, req)}
          aria-label={`Canto de la pieza ${number}`}
          {...grid('edgeBandingSides')}
          onChange={(e) => {
            const next = withCanto(req, e.target.value, boardEdgeBandings)
            if (next) onChange(next)
          }}
        >
          {cantoOptions(req).map((o) => (
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.label}
            </option>
          ))}
        </CFormSelect>
        {renderHandle(EDGE_COLS.edgeBandingSides)}
      </div>

      {/* Two options, so both are on screen and cost one click. Not a switch: a switch has two states
          and this control has THREE, because "" is real — the type is unstated and
          `displayedBandType` reads it off whichever tape is assigned. Unstated shows as neither
          pressed, and clicking the pressed one returns to it. CS/CD is the notation the seller
          types everywhere else; the word is on the title and on the accessible name. */}
      <div {...region('edgeBandingBandType')}>
        <CButtonGroup size="sm" role="group" aria-label={`Tipo de canto de la pieza ${number}`}>
          {BAND_TYPES.map((bt) => {
            const active = bt.value === bandType
            return (
              <CButton
                key={bt.value}
                type="button"
                color="primary"
                variant={active ? undefined : 'outline'}
                active={active}
                aria-pressed={active}
                disabled={!banded}
                title={`Canto ${bt.label.toLowerCase()}`}
                aria-label={`Canto ${bt.label.toLowerCase()}`}
                {...grid('edgeBandingBandType')}
                onClick={() =>
                  onChange({
                    ...req,
                    edgeBanding: withBandTypeToggle(
                      req.edgeBanding,
                      bt.value,
                      bandType,
                      boardEdgeBandings,
                    ),
                  })
                }
              >
                {bt.abbr}
              </CButton>
            )
          })}
        </CButtonGroup>
        {renderHandle(EDGE_COLS.edgeBandingBandType)}
      </div>

      <HoverTip
        {...region('edgeBandingProductId')}
        className="edges-cell__region edges-cell__tape"
        tip={
          missing
            ? 'Selecciona el tapacanto para el canto definido'
            : tape && `${tape.name} (${tape.code})`
        }
        container={container}
      >
        <SearchableSelect
          size="sm"
          value={String(req.edgeBanding.productId)}
          disabled={!banded}
          toggleText={tape ? tapeShortName(tape) : missing ? 'Falta' : '—'}
          ariaLabel={
            `Tapacanto de la pieza ${number}: ` +
            (tape ? `${tape.name} (${tape.code})` : missing ? 'falta elegirlo' : 'ninguno')
          }
          searchPlaceholder="Buscar tapacanto…"
          emptyText="Sin tapacantos que coincidan"
          options={tapacantoOptions(
            req.edgeBanding,
            bandType,
            boardEdgeBandings,
            edgeBandings,
            byId,
            inUse,
          )}
          onChange={(v) =>
            onChange({ ...req, edgeBanding: withBandingProduct(req.edgeBanding, v, byId) })
          }
          footerLabel="Seleccionar otro…"
          onFooterClick={onPickTape}
          container={container}
        />
        {renderHandle(EDGE_COLS.edgeBandingProductId)}
      </HoverTip>

      <div {...region('specialEdges')}>
        {specialEdgeTags(special, byId, req).map(({ productId, sides, label, product }) => {
          const fits = specialEdgeFits(product, thickness)
          return (
            <HoverTip
              key={productId}
              className="d-flex"
              tip={
                product
                  ? `${product.name} (${product.code}) en ${sidesDescription(sides, req)}` +
                    (fits ? '' : ' · no cubre el espesor del tablero')
                  : 'Tapacanto fuera del catálogo activo'
              }
              container={container}
            >
              <button
                type="button"
                className={`filter-chip filter-chip--sm filter-chip--button${fits && product ? '' : ' filter-chip--warning'}`}
                aria-label={`Canto especial ${label} de la pieza ${number}`}
                onClick={() => onAssist()}
              >
                +{label}
              </button>
            </HoverTip>
          )
        })}
        {req.hardEdgeCut === false && hasHardCut(req, byId, hardMm) && (
          <button
            type="button"
            className="filter-chip filter-chip--sm filter-chip--button"
            title="El canto duro no se descuenta: la pieza se corta a la medida final"
            aria-label={`Sin descuento de canto duro en la pieza ${number}`}
            onClick={() => onAssist()}
          >
            sin ✂ CD
          </button>
        )}
        <CButton
          size="sm"
          variant="ghost"
          color="secondary"
          type="button"
          className="p-1"
          title="Cantos por lado: cantos especiales y ✂ CD (escribe 2L CS BLN para agregarlo directo)"
          aria-label={`Cantos por lado de la pieza ${number}`}
          {...grid('specialEdges')}
          // Typing on it starts a canto especial, as the box it replaced did. Enter opens it empty.
          onKeyDown={(e) => {
            const typed = e.key.length === 1 && e.key !== ' '
            if (typed && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault()
              onAssist(e.key)
            } else if (e.key !== 'Enter') {
              onNavigate(e, EDGE_COLS.specialEdges)
            }
          }}
          onClick={() => onAssist()}
        >
          <Icon name="add" size="sm" />
        </CButton>
        {renderHandle(EDGE_COLS.specialEdges)}
      </div>
    </div>
  )
}

export default EdgesCell
