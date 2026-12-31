import { useId, useRef, useState } from 'react'
import {
  CAlert,
  CButton,
  CFormInput,
  CFormLabel,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { Modal, ModalTitle } from 'src/shared/components/Modal'
import {
  WORKSHOP_CODES,
  WORKSHOP_CODE_MAX_LENGTH,
  type WorkshopCodeField,
} from 'src/shared/utils/workshopCodes'
import { nextAssemblyCode } from 'src/shared/utils/assembly'
import type { RequirementForm } from './optimizerForm'
import { codesInUse } from './pieceWork'
import type { ModalContainer } from './types'

interface WorkAssistantProps {
  req: RequirementForm
  // The whole despiece: the codes already used in it are offered as one click.
  rows: RequirementForm[]
  pieceLabel: string
  // Typed on the grid and read by none of the rules (`workFieldOf`): asked here, never guessed.
  pendingText?: string
  // What is wrong with the row's assembly, and the setting's millimetres a layer grows.
  problems?: string[]
  assemblyMm: number
  container?: ModalContainer
  // Straight to the editor, like a keystroke in the grid: there is nothing to save.
  onWrite: (field: WorkshopCodeField, code: string) => void
  onAddLayer: () => void
  onClose: () => void
}

const EXAMPLE: Record<WorkshopCodeField, string> = {
  hingingCode: '2P (L) = 2 perforaciones en lo largo',
  groovingCode: 'RAN 3MM A 1,5',
  assemblyCode: 'E1, el mismo en todas las capas',
  divisionCode: 'DIV 2/50',
}
// The perforations the shop is asked for: 2 to 4, along the long side or the short one.
const PERFORATIONS = ['2P (L)', '3P (L)', '4P (L)', '2P (C)', '3P (C)']
const MAX_PICKS = 6

// The four works of a piece with their words, for the seller who does not know the codes by heart and
// for the ones the grid could not read. Each box is the field itself.
const WorkAssistant = ({
  req,
  rows,
  pieceLabel,
  pendingText = '',
  problems,
  assemblyMm,
  container,
  onWrite,
  onAddLayer,
  onClose,
}: WorkAssistantProps) => {
  const id = useId()
  const [pending, setPending] = useState(pendingText)
  const askRef = useRef<HTMLDivElement>(null)

  const picksOf = (field: WorkshopCodeField): string[] => {
    const own =
      field === 'hingingCode'
        ? PERFORATIONS
        : field === 'assemblyCode'
          ? [nextAssemblyCode(codesInUse(rows, field))]
          : []
    const all = [...new Set([...codesInUse(rows, field), ...own])]
    return all.filter((code) => code !== req[field]?.trim()).slice(0, MAX_PICKS)
  }

  return (
    <Modal
      visible
      onClose={onClose}
      size="lg"
      alignment="center"
      container={container}
      onFocus={(e) => {
        if (pending && e.target === e.currentTarget) {
          askRef.current?.querySelector('button')?.focus()
        }
      }}
    >
      <CModalHeader>
        <ModalTitle>Trabajos de taller · {pieceLabel}</ModalTitle>
      </CModalHeader>
      <CModalBody>
        {pending && (
          <CAlert color="warning">
            <div className="mb-2">
              <strong>«{pending}»</strong> no dice qué trabajo es. ¿Cuál es?
            </div>
            <div ref={askRef} className="d-flex flex-wrap gap-2">
              {WORKSHOP_CODES.map(({ field, label }) => {
                const taken = req[field]?.trim()
                return (
                  <CButton
                    key={field}
                    type="button"
                    size="sm"
                    color="secondary"
                    variant="outline"
                    disabled={!!taken}
                    title={taken ? `La pieza ya lleva ${label.toLowerCase()}: ${taken}` : undefined}
                    onClick={() => {
                      onWrite(field, pending)
                      setPending('')
                    }}
                  >
                    {label}
                  </CButton>
                )
              })}
            </div>
          </CAlert>
        )}

        <div className="work-assistant">
          {WORKSHOP_CODES.map(({ field, label }) => {
            const isAssembly = field === 'assemblyCode'
            const picks = picksOf(field)
            return (
              <div key={field}>
                <CFormLabel htmlFor={`${id}-${field}`} className="mb-1">
                  {label}
                </CFormLabel>
                <CFormInput
                  id={`${id}-${field}`}
                  value={req[field] ?? ''}
                  maxLength={WORKSHOP_CODE_MAX_LENGTH}
                  autoComplete="off"
                  placeholder={EXAMPLE[field]}
                  invalid={isAssembly && !!problems}
                  onChange={(e) => onWrite(field, e.target.value)}
                />
                {picks.length > 0 && (
                  <div className="d-flex flex-wrap gap-1 mt-1">
                    {picks.map((code) => (
                      <button
                        key={code}
                        type="button"
                        className="filter-chip filter-chip--sm filter-chip--button"
                        aria-label={`${label} ${code}`}
                        onClick={() => onWrite(field, code)}
                      >
                        {code}
                      </button>
                    ))}
                  </div>
                )}
                {isAssembly && (
                  <>
                    {problems?.map((problem) => (
                      <div key={problem} className="small text-danger mt-1">
                        {problem}
                      </div>
                    ))}
                    <div className="form-text">
                      Cada capa es una fila con el mismo código y se corta {assemblyMm} mm más por
                      medida, para rectificar.
                    </div>
                    <CButton
                      type="button"
                      size="sm"
                      color="secondary"
                      variant="outline"
                      className="mt-1"
                      title="Otra fila de la misma medida, sin canto, con el código de este ensamble"
                      onClick={onAddLayer}
                    >
                      <Icon name="addLayer" className="me-1" />
                      Agregar capa
                    </CButton>
                  </>
                )}
              </div>
            )
          })}
        </div>
      </CModalBody>
      <CModalFooter>
        <CButton color="primary" type="button" onClick={onClose}>
          Listo
        </CButton>
      </CModalFooter>
    </Modal>
  )
}

export default WorkAssistant
