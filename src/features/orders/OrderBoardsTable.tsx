import {
  CBadge,
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'

import { stripHalfSuffix } from 'src/shared/utils/halfBoard'
import { fmtM2, fmtMoney, fmtPercent } from 'src/shared/utils/format'
import LineItemList from 'src/shared/components/LineItemList'
import type { OrderLine } from './types'

// The material half of the billing snapshot: one row per board, priced at what it cost the day
// the quote was confirmed. Rendered bare — the chrome belongs to the call site, as with
// `MaterialGroups` and `StatusHistoryTable`.
//
// Split out of `OrderLinesTable`, which printed boards and edge banding in one table using the
// boards' vocabulary: a tapacanto line read "Cant. 31.5" (those are metres) under an "Eficiencia"
// column that is meaningless for a tape. Two tables cost one heading each and let every column
// header be true of every row under it.
//
// `.summary-table` rather than the grey `bg-body-tertiary` the header cells used to carry: this is
// a read-out table like every other one in the app, and the brand rule is what marks it as such.
// Those utility classes had to go, not just lose priority — Bootstrap's background utilities are
// `!important` and would beat the `.summary-table` rule whatever the order of the stylesheets.
//
// Prices with and without tax side by side (business asked to see the tax-included price, the one a
// client is told at the counter); the server prices both at the order's frozen rate. On a phone the
// amount is the one with tax and the net rides in the meta line.

interface OrderBoardsTableProps {
  lines: OrderLine[]
}

const OrderBoardsTable = ({ lines }: OrderBoardsTableProps) => {
  if (lines.length === 0) return null

  return (
    <>
      {/* Phone and the `md` tablets: the nine columns become a stacked list; the table is the `lg`+
          view. With the price with and without tax it needs ~750px, and from `md` to `lg` the page
          gives it ~600 — the table scrolled sideways there, hiding Eficiencia and Área. */}
      <LineItemList
        className="d-lg-none"
        items={lines.map((l) => ({
          key: l.id,
          title: (
            <>
              {stripHalfSuffix(l.productName) ?? '—'}{' '}
              {l.halfBoard && <CBadge color="info">½ medio</CBadge>}
            </>
          ),
          detail:
            l.unitPriceWithTax != null
              ? `${l.quantity} × ${fmtMoney(l.unitPriceWithTax)} c/IVA`
              : `${l.quantity} × ${fmtMoney(l.unitPriceSnapshot)}`,
          meta: [
            l.lineTotalWithTax != null ? `s/IVA ${fmtMoney(l.lineTotal)}` : null,
            l.productCode,
            l.avgEfficiency != null ? fmtPercent(l.avgEfficiency) : null,
            l.totalAreaM2 != null ? fmtM2(l.totalAreaM2, 3) : null,
          ]
            .filter(Boolean)
            .join(' · '),
          amount: fmtMoney(l.lineTotalWithTax ?? l.lineTotal),
        }))}
      />
      <div className="d-none d-lg-block">
        <CTable small responsive hover className="summary-table mb-0">
          <CTableHead>
            <CTableRow>
              {/* "Material", not "Tablero": a row here can be a catalog board, a retazo of the
              workshop or one the client brought — the same wording the optimizer's own summary
              settled on. */}
              <CTableHeaderCell>Material</CTableHeaderCell>
              <CTableHeaderCell>Código</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Cant.</CTableHeaderCell>
              <CTableHeaderCell className="text-end">P. unit. s/IVA</CTableHeaderCell>
              <CTableHeaderCell className="text-end">P. unit. c/IVA</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Total s/IVA</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Total c/IVA</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Eficiencia avg</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Área</CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {lines.map((l) => (
              <CTableRow key={l.id}>
                <CTableDataCell>
                  {stripHalfSuffix(l.productName) ?? '—'}{' '}
                  {l.halfBoard && <CBadge color="info">½ medio</CBadge>}
                </CTableDataCell>
                <CTableDataCell className="text-nowrap">{l.productCode ?? '—'}</CTableDataCell>
                <CTableDataCell className="text-end">{l.quantity}</CTableDataCell>
                <CTableDataCell className="text-end">
                  {fmtMoney(l.unitPriceSnapshot)}
                </CTableDataCell>
                <CTableDataCell className="text-end">{fmtMoney(l.unitPriceWithTax)}</CTableDataCell>
                <CTableDataCell className="text-end">{fmtMoney(l.lineTotal)}</CTableDataCell>
                <CTableDataCell className="text-end fw-semibold">
                  {fmtMoney(l.lineTotalWithTax)}
                </CTableDataCell>
                <CTableDataCell className="text-end">{fmtPercent(l.avgEfficiency)}</CTableDataCell>
                <CTableDataCell className="text-end">{fmtM2(l.totalAreaM2, 3)}</CTableDataCell>
              </CTableRow>
            ))}
          </CTableBody>
        </CTable>
      </div>
    </>
  )
}

export default OrderBoardsTable
