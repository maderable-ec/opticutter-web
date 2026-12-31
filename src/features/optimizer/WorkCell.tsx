import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { CButton, CFormInput } from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { useToastStore } from 'src/shared/store/toastStore'
import { WORKSHOP_CODES, WORKSHOP_CODE_MAX_LENGTH } from 'src/shared/utils/workshopCodes'
import type { WorkshopCodeField } from 'src/shared/utils/workshopCodes'
import type { RequirementForm } from './optimizerForm'
import { workFieldOf, workTags } from './pieceWork'

interface WorkCellProps {
  req: RequirementForm
  // The piece's number, for the accessible names.
  number: number
  // What is wrong with the row's assembly (blocks saving), and the setting's millimetres.
  problems?: string[]
  assemblyMm: number
  // Grid wiring, as on every other input of the table.
  row: number
  col: number
  onFocus: () => void
  onNavigate: (e: KeyboardEvent<HTMLInputElement>) => void
  onWrite: (field: WorkshopCodeField, code: string) => void
  // Opens the assistant; with a text, to ask which work it is.
  onAssist: (text?: string) => void
}

// The «Taller» cell: a tag per work and one box to type the next. Enter (or leaving the cell) files the
// code under the work it names (`workFieldOf`); one that names none is asked on Enter, and leaving the
// cell keeps it in the box, red, with a toast — it is not on the piece yet. A work the piece already
// has is never overwritten: its tag is removed first, or edited in the assistant.
const WorkCell = ({
  req,
  number,
  problems,
  assemblyMm,
  row,
  col,
  onFocus,
  onNavigate,
  onWrite,
  onAssist,
}: WorkCellProps) => {
  const addToast = useToastStore((s) => s.addToast)
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)

  const commit = (ask: boolean) => {
    const code = text.trim()
    if (!code) return
    const field = workFieldOf(code)
    if (!field) {
      if (ask) {
        setText('')
        onAssist(code)
        return
      }
      setInvalid(true)
      addToast(
        `«${code}» no se agregó a la pieza ${number}: no dice qué trabajo es. Pulsa Enter en la celda para elegirlo.`,
        'warning',
      )
      return
    }
    const taken = req[field]?.trim()
    if (taken) {
      const label = WORKSHOP_CODES.find((c) => c.field === field)?.label.toLowerCase()
      setInvalid(true)
      addToast(
        `La pieza ${number} ya lleva ${label} «${taken}»: quítalo para poner «${code}».`,
        'warning',
      )
      return
    }
    onWrite(field, code)
    setText('')
    setInvalid(false)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter with something typed files it; on an empty box it keeps the grid's meaning (next row, or
    // a new one on the last row).
    if (e.key === 'Enter' && text.trim()) {
      e.preventDefault()
      e.stopPropagation()
      commit(true)
      return
    }
    onNavigate(e)
  }

  const tags = workTags(req)
  return (
    <div className="work-cell">
      {tags.map(({ field, label, code }) => {
        const broken = field === 'assemblyCode' && problems
        const layer = field === 'assemblyCode' && req.assemblyAllowance
        return (
          <span
            key={field}
            className={`filter-chip filter-chip--sm${broken ? ' filter-chip--danger' : ''}`}
            title={
              broken
                ? broken.join('\n')
                : `${label}: ${code}${layer ? ` · capa que se corta ${assemblyMm} mm más para rectificar` : ''}`
            }
          >
            <span className="text-truncate">{code}</span>
            <button
              type="button"
              className="filter-chip-remove"
              aria-label={`Quitar ${label.toLowerCase()} ${code} de la pieza ${number}`}
              onClick={() => onWrite(field, '')}
            >
              <Icon name="close" size="sm" />
            </button>
          </span>
        )
      })}
      <div className="work-cell__entry">
        <CFormInput
          size="sm"
          data-row={row}
          data-col={col}
          data-field="work"
          maxLength={WORKSHOP_CODE_MAX_LENGTH}
          value={text}
          invalid={invalid}
          aria-label={`Trabajo de taller de la pieza ${number}`}
          title="Código del taller: 2P (L), RAN 3MM, E1, DIV 2/50…"
          onFocus={onFocus}
          onChange={(e) => {
            setText(e.target.value)
            setInvalid(false)
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => commit(false)}
        />
        <CButton
          size="sm"
          variant="ghost"
          color="secondary"
          type="button"
          className="p-1"
          title="Asistente de trabajos de taller"
          aria-label={`Trabajos de taller de la pieza ${number}`}
          // The box keeps the focus, so what is typed in it travels to the assistant instead of being
          // refused on the way out.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const code = text.trim()
            if (code) commit(true)
            if (!code || workFieldOf(code)) onAssist()
          }}
        >
          <Icon name="add" size="sm" />
        </CButton>
      </div>
    </div>
  )
}

export default WorkCell
