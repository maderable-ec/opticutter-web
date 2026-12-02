import { useId, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  CAlert,
  CButton,
  CFormLabel,
  CFormTextarea,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'

import { MASK } from 'src/shared/analytics'
import { apiErrorMessage } from 'src/shared/api/errors'
import { Modal, ModalTitle } from 'src/shared/components/Modal'
import Spinner from 'src/shared/components/Spinner'
import Icon from 'src/shared/icons/Icon'
import { clientName } from 'src/shared/utils/format'
import ClientForm from './ClientForm'
import ClientPicker from './ClientPicker'
import { useCreateClient, useUpdateClient } from './useClients'
import type { Client, ClientPayload } from './types'

// Correcting the client a quote or an order was raised for: the seller picked the wrong one. The
// quote's detail and the order's ⋮ open it; each passes what saving does and what it says about it.
//
// One dialog, two views, never two dialogs stacked: «Nuevo cliente» and «Completar datos» swap the
// body for the same `ClientForm` the /clients page uses (it brings its own body and footer), and
// saving it comes back here with that client picked. A second `Modal` on top of this one fought
// CoreUI's focus trap.

interface ChangeClientModalProps {
  visible: boolean
  onClose: () => void
  current: Client
  // Saves the change. The caller owns the mutation, so the dialog reads its state from here.
  onConfirm: (client: Client, note: string) => void
  pending: boolean
  error: Error | null
  // Once the quote left `draft` (and for an order), the new client must have a phone: the same rule
  // the review link has. The server refuses it too; this says it before the click.
  requirePhone: boolean
  // An optional note for the history (the order's dialog asks for one, the quote's does not).
  withNote?: boolean
  // What changing it does to the record, in one or two sentences.
  hint: ReactNode
}

type View = { kind: 'pick' } | { kind: 'form'; client: Client | null }

const ChangeClientModal = ({
  visible,
  onClose,
  current,
  onConfirm,
  pending,
  error,
  requirePhone,
  withNote = false,
  hint,
}: ChangeClientModalProps) => {
  const qc = useQueryClient()
  const noteId = useId()
  const [view, setView] = useState<View>({ kind: 'pick' })
  const [picked, setPicked] = useState<Client | null>(null)
  const [search, setSearch] = useState('')
  const [note, setNote] = useState('')

  // Every opening starts clean, also after a save closed it from outside: the state is reset while
  // rendering when `visible` turns on (React's pattern for state that follows a prop), not in an
  // effect, so a reopened dialog never paints the last client picked for a frame.
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (visible) {
      setView({ kind: 'pick' })
      setPicked(null)
      setSearch('')
      setNote('')
    }
  }

  const createClient = useCreateClient()
  const updateClient = useUpdateClient()
  const formMutation = view.kind === 'form' && view.client ? updateClient : createClient

  const openForm = (client: Client | null) => {
    createClient.reset()
    updateClient.reset()
    setView({ kind: 'form', client })
  }

  // Same as the quote step: the saved client is picked at once, and the picker's list (its own
  // `clients-min` key, which the CRUD hooks do not invalidate) is refreshed by hand.
  const submitForm = (data: ClientPayload) => {
    const editing = view.kind === 'form' ? view.client : null
    const onSuccess = (client: Client) => {
      void qc.invalidateQueries({ queryKey: ['clients-min'] })
      setPicked(client)
      setSearch(client.identifier)
      setView({ kind: 'pick' })
    }
    if (editing) updateClient.mutate({ id: editing.id, data }, { onSuccess })
    else createClient.mutate(data, { onSuccess })
  }

  const same = !!picked && String(picked.id) === String(current.id)
  const missingPhone = requirePhone && !!picked && !picked.phone
  const blocked = !picked || same || missingPhone || pending

  return (
    <Modal visible={visible} onClose={onClose} backdrop="static" fullscreen="md">
      <CModalHeader>
        <ModalTitle>
          {view.kind === 'pick'
            ? 'Cambiar cliente'
            : view.client
              ? 'Completar datos del cliente'
              : 'Nuevo cliente'}
        </ModalTitle>
      </CModalHeader>
      {view.kind === 'form' ? (
        <ClientForm
          key={view.client?.id ?? 'new'}
          client={view.client}
          onSubmit={submitForm}
          onCancel={() => setView({ kind: 'pick' })}
          isSubmitting={formMutation.isPending}
          error={formMutation.error}
        />
      ) : (
        <>
          <CModalBody>
            <p className="small text-body-secondary mb-3">
              Cliente actual:{' '}
              <span className="fw-semibold text-body" {...MASK}>
                {clientName(current)} @{current.identifier}
              </span>
            </p>
            <div className="d-flex justify-content-between align-items-center gap-2 mb-1">
              <CFormLabel className="mb-0">Cliente correcto</CFormLabel>
              <CButton
                size="sm"
                color="primary"
                variant="outline"
                type="button"
                onClick={() => openForm(null)}
              >
                <Icon name="addClient" className="me-1" />
                Nuevo cliente
              </CButton>
            </div>
            <ClientPicker
              value={picked}
              onChange={setPicked}
              search={search}
              onSearchChange={setSearch}
              onCreateNew={() => openForm(null)}
            />
            {same && (
              <div className="small text-body-secondary mt-2">
                Es el cliente que ya tiene. Elige otro.
              </div>
            )}
            {missingPhone && picked && (
              <CAlert
                color="warning"
                className="mt-2 mb-0 py-2 small d-flex flex-wrap gap-2 align-items-center"
              >
                <span>Este cliente no tiene celular registrado y lo necesita.</span>
                <CButton
                  size="sm"
                  color="warning"
                  type="button"
                  className="ms-auto"
                  onClick={() => openForm(picked)}
                >
                  Completar datos
                </CButton>
              </CAlert>
            )}
            {withNote && (
              <>
                <CFormLabel htmlFor={noteId} className="mt-3">
                  Motivo/nota (opcional)
                </CFormLabel>
                <CFormTextarea
                  id={noteId}
                  rows={2}
                  maxLength={400}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Por qué se corrige…"
                />
              </>
            )}
            <div className="form-text mt-3">{hint}</div>
            {error && (
              <div className="text-danger small mt-2">
                {apiErrorMessage(error, 'No se pudo cambiar el cliente.')}
              </div>
            )}
          </CModalBody>
          <CModalFooter>
            <CButton color="secondary" variant="outline" onClick={onClose}>
              Cancelar
            </CButton>
            <CButton
              color="primary"
              disabled={blocked}
              onClick={() => picked && onConfirm(picked, note.trim())}
            >
              {pending ? <Spinner size="sm" /> : 'Cambiar cliente'}
            </CButton>
          </CModalFooter>
        </>
      )}
    </Modal>
  )
}

export default ChangeClientModal
