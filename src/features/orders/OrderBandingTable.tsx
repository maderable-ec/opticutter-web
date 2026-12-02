import {
  CTable,
  CTableBody,
  CTableDataCell,
  CTableHead,
  CTableHeaderCell,
  CTableRow,
} from '@coreui/react'

import { fmtMeters, fmtMoney } from 'src/shared/utils/format'
import LineItemList from 'src/shared/components/LineItemList'
import type { OrderLine } from './types'

// The edge-banding half of the billing snapshot, billed by the metre. Sibling of
// `OrderBoardsTable`; see its header for why the two are separate tables.
//
// The metres are the BILLED ones — net plus the waste factor, computed server-side and frozen
// here — which is why they carry decimals and why the column says "Metros" rather than "Cant.".
// `linearM` and `quantity` hold the same number by contract; the first is the one that names it.
//
// With and without tax side by side, as in `OrderBoardsTable`.

interface OrderBandingTableProps {
  lines: OrderLine[]
}

const OrderBandingTable = ({ lines }: OrderBandingTableProps) => {
  if (lines.length === 0) return null

  return (
    <>
      {/* Below `lg` a stacked list, as in `OrderBoardsTable` (and for the same width). */}
      <LineItemList
        className="d-lg-none"
        items={lines.map((l) => ({
          key: l.id,
          title: l.productName ?? '—',
          detail:
            l.unitPriceWithTax != null
              ? `${fmtMeters(l.linearM ?? l.quantity)} × ${fmtMoney(l.unitPriceWithTax)}/m c/IVA`
              : `${fmtMeters(l.linearM ?? l.quantity)} × ${fmtMoney(l.unitPriceSnapshot)}/m`,
          meta:
            [l.lineTotalWithTax != null ? `s/IVA ${fmtMoney(l.lineTotal)}` : null, l.productCode]
              .filter(Boolean)
              .join(' · ') || undefined,
          amount: fmtMoney(l.lineTotalWithTax ?? l.lineTotal),
        }))}
      />
      <div className="d-none d-lg-block">
        <CTable small responsive hover className="summary-table mb-0">
          <CTableHead>
            <CTableRow>
              <CTableHeaderCell>Tapacanto</CTableHeaderCell>
              <CTableHeaderCell>Código</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Metros</CTableHeaderCell>
              <CTableHeaderCell className="text-end">
                Precio/<span className="unit">m</span> s/IVA
              </CTableHeaderCell>
              <CTableHeaderCell className="text-end">
                Precio/<span className="unit">m</span> c/IVA
              </CTableHeaderCell>
              <CTableHeaderCell className="text-end">Total s/IVA</CTableHeaderCell>
              <CTableHeaderCell className="text-end">Total c/IVA</CTableHeaderCell>
            </CTableRow>
          </CTableHead>
          <CTableBody>
            {lines.map((l) => (
              <CTableRow key={l.id}>
                <CTableDataCell>{l.productName ?? '—'}</CTableDataCell>
                <CTableDataCell className="text-nowrap">{l.productCode ?? '—'}</CTableDataCell>
                <CTableDataCell className="text-end">
                  {fmtMeters(l.linearM ?? l.quantity)}
                </CTableDataCell>
                <CTableDataCell className="text-end">
                  {fmtMoney(l.unitPriceSnapshot)}
                </CTableDataCell>
                <CTableDataCell className="text-end">{fmtMoney(l.unitPriceWithTax)}</CTableDataCell>
                <CTableDataCell className="text-end">{fmtMoney(l.lineTotal)}</CTableDataCell>
                <CTableDataCell className="text-end fw-semibold">
                  {fmtMoney(l.lineTotalWithTax)}
                </CTableDataCell>
              </CTableRow>
            ))}
          </CTableBody>
        </CTable>
      </div>
    </>
  )
}

export default OrderBandingTable
