import { CAlert, CButton } from '@coreui/react'

interface MissingSideAlertProps {
  // Flat indices of the pieces (`piecesMissingWorkSide`).
  rows: number[]
  // Jumps to a row, where the jump exists (the wizard's Despiece); the rows are named either way.
  onGo?: (flat: number) => void
  // What the seller cannot do until it is said, in their words.
  blocks: string
}

// Perforations that do not say which side they go on (`2P`): the shop would have to ask, or guess.
const MissingSideAlert = ({ rows, onGo, blocks }: MissingSideAlertProps) => {
  if (rows.length === 0) return null
  return (
    <CAlert color="warning" className="py-2 small">
      {rows.length === 1 ? 'La pieza ' : 'Las piezas '}
      {rows.map((i, n) => (
        <span key={i}>
          {n > 0 && ', '}
          {onGo ? (
            <CButton
              color="link"
              size="sm"
              type="button"
              className="p-0 align-baseline"
              onClick={() => onGo(i)}
            >
              #{i + 1}
            </CButton>
          ) : (
            `#${i + 1}`
          )}
        </span>
      ))}{' '}
      {rows.length === 1 ? 'lleva' : 'llevan'} perforaciones sin decir en qué lado. Elige largo (L)
      o corto (C) en «Taller». {blocks}
    </CAlert>
  )
}

export default MissingSideAlert
