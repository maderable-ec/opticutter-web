import {
  CButton,
  CButtonGroup,
  CDropdown,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import type { BoardProduct } from 'src/features/products/types'
import type { ModalContainer } from './types'
import type { MaterialForm } from './optimizerForm'
import { materialLabel } from './optimizerForm'
import type { PiecesEditor } from './usePiecesEditor'
import { COPYABLE_FIELDS } from './usePiecesEditor'
import { usePasteCopiedCell } from './usePasteCopiedCell'

// Everything that acts on the rows you just touched: undo, and the bulk actions for the current
// selection. Contextual by nature — it renders nothing until there is something to act on, which is
// what lets the optimizer keep it in the pinned footer instead of paying a toolbar for it. The
// selection can be made at the bottom of a 50-row list, and the actions are still one click away.
//
// It also holds the cell copied with Ctrl+C: what is copied, a ✕ to let go of it, and — with rows
// checked — «Pegar», the mouse's way to the same paste as Ctrl+V.

interface PiecesSelectionBarProps {
  editor: PiecesEditor
  materials: MaterialForm[]
  boards: BoardProduct[]
  // Fullscreen portal target for the "Mover a…" menu.
  container?: ModalContainer
}

const PiecesSelectionBar = ({ editor, materials, boards, container }: PiecesSelectionBarProps) => {
  const {
    selected,
    undo,
    canUndo,
    duplicateSelected,
    removeSelected,
    moveSelectedTo,
    copied,
    clearCopied,
  } = editor
  const pasteCopiedCell = usePasteCopiedCell(editor)
  const hasSelection = selected.size > 0
  const copiedName = copied ? (COPYABLE_FIELDS[copied.field] ?? 'Celda') : null

  if (!canUndo && !hasSelection && !copied) return null

  return (
    <div className="d-flex flex-wrap align-items-center gap-2">
      {canUndo && (
        <CButton
          size="sm"
          color="secondary"
          variant="ghost"
          type="button"
          title="Deshacer (Ctrl+Z)"
          onClick={undo}
        >
          <Icon name="undo" className="me-1" />
          Deshacer
        </CButton>
      )}
      {copied && (
        <span className="d-inline-flex align-items-center gap-1 small text-body-secondary">
          <Icon name="copy" size="sm" />
          Copiado: {copiedName}
          <CButton
            size="sm"
            color="secondary"
            variant="ghost"
            type="button"
            className="p-0 px-1"
            title="Soltar la celda copiada (Esc)"
            aria-label="Soltar la celda copiada"
            onClick={clearCopied}
          >
            ✕
          </CButton>
        </span>
      )}
      {copied && hasSelection && (
        <CButton
          size="sm"
          color="primary"
          variant="outline"
          type="button"
          title={`Pegar ${copiedName?.toLowerCase()} en las piezas seleccionadas (Ctrl+V)`}
          onClick={() => pasteCopiedCell(selected)}
        >
          <Icon name="paste" className="me-1" />
          Pegar {copiedName?.toLowerCase()} ({selected.size})
        </CButton>
      )}
      {hasSelection && (
        <>
          <CDropdown variant="btn-group" portal container={container}>
            <CDropdownToggle size="sm" color="secondary" variant="outline">
              <Icon name="moveTo" className="me-1" />
              Mover a… ({selected.size})
            </CDropdownToggle>
            <CDropdownMenu>
              {materials.length === 0 && <CDropdownItem disabled>No hay materiales</CDropdownItem>}
              {materials.map((m) => (
                <CDropdownItem
                  key={m.uid}
                  as="button"
                  type="button"
                  onClick={() => moveSelectedTo(m.uid)}
                >
                  {materialLabel(m, boards)}
                </CDropdownItem>
              ))}
            </CDropdownMenu>
          </CDropdown>
          <CButtonGroup size="sm">
            <CButton color="secondary" variant="outline" type="button" onClick={duplicateSelected}>
              <Icon name="copy" className="me-1" />
              Duplicar ({selected.size})
            </CButton>
            <CButton
              color="danger"
              variant="outline"
              type="button"
              title="Eliminar las piezas seleccionadas (Supr)"
              onClick={removeSelected}
            >
              <Icon name="delete" className="me-1" />
              Eliminar ({selected.size})
            </CButton>
          </CButtonGroup>
        </>
      )}
    </div>
  )
}

export default PiecesSelectionBar
