import { useId, useState, type ReactNode } from 'react'
import {
  CButton,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'

import { apiErrorMessage } from 'src/shared/api/errors'
import { Modal, ModalTitle } from 'src/shared/components/Modal'
import Spinner from 'src/shared/components/Spinner'
import { useActiveBranches } from './useBranches'

// Moving a record to another branch: an order rebalanced before the shop floor starts, or a quote
// raised in the wrong branch. Each caller owns its mutation and passes what saving does.

interface ChangeBranchModalProps {
  visible: boolean
  onClose: () => void
  // The branch the record is in now: left out of the list.
  currentBranchId: number
  onConfirm: (branchId: number, note: string) => void
  pending: boolean
  error: Error | null
  // An optional note for the history (the order's dialog asks for one, the quote's does not).
  withNote?: boolean
  // What moving it does to the record, in a sentence or two.
  hint?: ReactNode
}

const ChangeBranchModal = ({
  visible,
  onClose,
  currentBranchId,
  onConfirm,
  pending,
  error,
  withNote = false,
  hint,
}: ChangeBranchModalProps) => {
  const selectId = useId()
  const noteId = useId()
  const { data: activeBranches = [] } = useActiveBranches()
  const [target, setTarget] = useState('')
  const [note, setNote] = useState('')

  // Every opening starts clean, reset while rendering when `visible` turns on (the same pattern as
  // ChangeClientModal), so a reopened dialog never paints the last branch picked.
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (visible) {
      setTarget('')
      setNote('')
    }
  }

  const options = activeBranches.filter((b) => b.id !== currentBranchId)

  return (
    <Modal visible={visible} onClose={onClose} fullscreen="md">
      <CModalHeader>
        <ModalTitle>Cambiar sucursal</ModalTitle>
      </CModalHeader>
      <CModalBody>
        <CFormLabel htmlFor={selectId}>Sucursal destino</CFormLabel>
        <CFormSelect id={selectId} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">— Seleccionar sucursal —</option>
          {options.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.code})
            </option>
          ))}
        </CFormSelect>
        {withNote && (
          <>
            <CFormLabel htmlFor={noteId} className="mt-3">
              Motivo/nota (opcional)
            </CFormLabel>
            <CFormTextarea
              id={noteId}
              rows={2}
              maxLength={512}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Motivo o comentario…"
            />
          </>
        )}
        {hint && <div className="form-text mt-3">{hint}</div>}
        {error && (
          <div className="text-danger small mt-2">
            {apiErrorMessage(error, 'No se pudo cambiar la sucursal.')}
          </div>
        )}
      </CModalBody>
      <CModalFooter>
        <CButton color="secondary" variant="outline" onClick={onClose}>
          Cancelar
        </CButton>
        <CButton
          color="primary"
          onClick={() => target && onConfirm(Number(target), note.trim())}
          disabled={!target || pending}
        >
          {pending ? <Spinner size="sm" /> : 'Mover'}
        </CButton>
      </CModalFooter>
    </Modal>
  )
}

export default ChangeBranchModal
