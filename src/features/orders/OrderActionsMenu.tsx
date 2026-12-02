import {
  CDropdown,
  CDropdownDivider,
  CDropdownHeader,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
} from '@coreui/react'

import Icon from 'src/shared/icons/Icon'
import type { PiecesExportFormat } from './types'

// The order's paperwork and its administrative moves, in one ⋮ — the same grammar as the
// optimizer's menu (sections that render only when their handler arrives, muted headers, items as
// buttons), but a component of its own rather than two more sections bolted onto
// `OptimizerActionsMenu`: that one already carries twenty-five props for two call sites, and not
// one entry of its "Documento" section (review link, ver orden, eliminar) means anything
// on an order.
//
// It replaces two full-width cards on the detail page: "Documentos y factura" — five buttons of
// which at most one gets pressed per visit — and the lone "Cambiar sucursal" button that was the
// second row of the "Acciones" card, where it sat next to the status transitions as if it were one.
//
// "Documentos" holds ONE pdf per order (the ORDEN DE PEDIDO with its diagram, annexes and the
// delivery block the client signs) — the production and dispatch sheets no longer exist — plus the
// cut list in the two files the workshop's commercial cutting program loads.

interface OrderActionsMenuProps {
  onOrderPdf?: () => void
  onExportPieces?: (format: PiecesExportFormat) => void
  // Omitted once a factura is already linked — the identity block shows the id, so a permanently
  // disabled entry repeating it would be the section's only content on most closed orders.
  onInvoice?: () => void
  onChangeBranch?: () => void
  // Correcting the client: only while the order is `confirmed` (before payment and the invoice).
  onChangeClient?: () => void
  // Priority attention. Omitted once the order is closed — prioritizing an order the workshop board
  // no longer lists means nothing, and the API refuses it.
  onTogglePriority?: () => void
  // Only decides the entry's wording: the same item both marks and unmarks.
  isPriority?: boolean
}

// The export entries, in menu order.
const PIECES_EXPORTS: { format: PiecesExportFormat; label: string }[] = [
  { format: 'csv', label: 'Piezas CSV' },
  { format: 'xml', label: 'Piezas XML' },
]

const OrderActionsMenu = ({
  onOrderPdf,
  onExportPieces,
  onInvoice,
  onChangeBranch,
  onChangeClient,
  onTogglePriority,
  isPriority = false,
}: OrderActionsMenuProps) => {
  const hasDocs = !!(onOrderPdf || onExportPieces)
  const hasManage = !!(onInvoice || onChangeBranch || onChangeClient || onTogglePriority)

  return (
    <CDropdown alignment="end" portal>
      <CDropdownToggle color="secondary" variant="outline" caret={false} title="Acciones">
        <Icon name="overflow" />
      </CDropdownToggle>
      <CDropdownMenu style={{ minWidth: 260 }}>
        {hasDocs && (
          <>
            <CDropdownHeader className="text-body-secondary small">Documentos</CDropdownHeader>
            {onOrderPdf && (
              <CDropdownItem
                as="button"
                type="button"
                className="d-flex align-items-center"
                onClick={onOrderPdf}
              >
                <Icon name="external" className="me-2" />
                Orden de pedido PDF
              </CDropdownItem>
            )}
            {onExportPieces &&
              PIECES_EXPORTS.map(({ format, label }) => (
                <CDropdownItem
                  key={format}
                  as="button"
                  type="button"
                  className="d-flex align-items-center"
                  onClick={() => onExportPieces(format)}
                >
                  <Icon name="download" className="me-2" />
                  {label}
                </CDropdownItem>
              ))}
          </>
        )}

        {hasDocs && hasManage && <CDropdownDivider />}

        {hasManage && (
          <>
            <CDropdownHeader className="text-body-secondary small">Gestión</CDropdownHeader>
            {onInvoice && (
              <CDropdownItem
                as="button"
                type="button"
                className="d-flex align-items-center"
                onClick={onInvoice}
              >
                <Icon name="invoice" className="me-2" />
                Asociar factura…
              </CDropdownItem>
            )}
            {onChangeBranch && (
              <CDropdownItem
                as="button"
                type="button"
                className="d-flex align-items-center"
                onClick={onChangeBranch}
              >
                <Icon name="branches" className="me-2" />
                Cambiar sucursal…
              </CDropdownItem>
            )}
            {onChangeClient && (
              <CDropdownItem
                as="button"
                type="button"
                className="d-flex align-items-center"
                onClick={onChangeClient}
              >
                <Icon name="clients" className="me-2" />
                Cambiar cliente…
              </CDropdownItem>
            )}
            {onTogglePriority && (
              <CDropdownItem
                as="button"
                type="button"
                className="d-flex align-items-center"
                onClick={onTogglePriority}
              >
                <Icon name="priority" className="me-2" />
                {isPriority ? 'Quitar prioridad…' : 'Marcar como prioritaria…'}
              </CDropdownItem>
            )}
          </>
        )}
      </CDropdownMenu>
    </CDropdown>
  )
}

export default OrderActionsMenu
