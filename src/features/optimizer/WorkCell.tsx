import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { CButton } from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { useToastStore } from 'src/shared/store/toastStore'
import type { AdditionalService } from 'src/features/services/types'
import type { RequirementForm } from './optimizerForm'
import { addWork, replaceWork, workDoubt, type WorkKey } from './pieceWork'
import { rowWorks, writtenWorks, type RowWork } from './readWork'
import type { ModalContainer } from './types'
import WorkEntry from './WorkEntry'

interface WorkCellProps {
  req: RequirementForm
  // The piece's number, for the accessible names.
  number: number
  // The catalog that reads the codes; empty while it loads, and on a designer's project.
  services: AdditionalService[]
  // Codes to offer as they are typed (`knownWorks`).
  known: string[]
  // What is wrong with the row's assembly (blocks saving), and the setting's millimetres.
  problems?: string[]
  assemblyMm: number
  container?: ModalContainer
  // Grid wiring, as on every other input of the table.
  row: number
  col: number
  onFocus: () => void
  onNavigate: (e: KeyboardEvent<HTMLInputElement>) => void
  onChange: (next: RequirementForm) => void
  onAssist: () => void
}

interface Tag {
  key: WorkKey
  text: string
  title: string
  tone: '' | 'warning' | 'danger'
}

// What a tag's title says: the service and what it bills, or that nothing does.
const billing = ({ text, service, serviceId, units }: RowWork): string => {
  if (!service) {
    return serviceId
      ? `«${text}»: su servicio ya no está en el catálogo`
      : `«${text}» llega al taller sin cobro: ningún servicio lo lee. Elígelo en el asistente («+»).`
  }
  if (service.chargeBy === 'count') return `${service.name}: ${units} por pieza, se cobra solo`
  if (service.chargeBy === 'piece') return `${service.name}: se cobra solo, por pieza`
  return `${service.name}: su cobro se agrega en Costos`
}

// The «Taller» cell: a field of tags, one per work, with the box that takes the next one among them,
// and beside it the button of the assistant.
// Enter, or leaving the field, files the code in the shop's form; touching a tag puts it back in the
// box to correct it, and Backspace on the empty box takes the last one off. Red is what the shop could
// not make (a side unsaid, a broken assembly); amber, what nothing charges or looks like a slip.
const WorkCell = ({
  req,
  number,
  services,
  known,
  problems,
  assemblyMm,
  container,
  row,
  col,
  onFocus,
  onNavigate,
  onChange,
  onAssist,
}: WorkCellProps) => {
  const addToast = useToastStore((s) => s.addToast)
  const inputRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  // The tag being corrected: its text is in the box, and it stays on the row until the box is filed.
  const [editing, setEditing] = useState<Tag | null>(null)

  const clear = () => {
    setText('')
    setInvalid(false)
    setEditing(null)
  }

  // False when the code stays in the box, with the reason in a toast.
  const file = (raw: string, asIs = false): boolean => {
    if (editing ? !asIs && raw.trim() === editing.text : !raw.trim()) {
      clear()
      return true
    }
    const stands = asIs ? { services } : undefined
    const next = editing ? replaceWork(req, editing.key, raw, stands) : addWork(req, raw, stands)
    if (typeof next === 'string') {
      setInvalid(true)
      addToast(`La pieza ${number} ${next}.`, 'warning')
      return false
    }
    onChange(next)
    clear()
    return true
  }

  // Until some service is written work, nothing was meant to bill itself and no tag warns about it.
  const bills = writtenWorks(services).length > 0
  const tags: Tag[] = rowWorks(req, services).map((w) => {
    const doubt = workDoubt(req, w)
    if (doubt) {
      const title = `${doubt.ask} Pulsa «${w.text}» para corregirlo.`
      return { key: w.key, text: w.text, title, tone: doubt.keep ? 'warning' : 'danger' }
    }
    if (!bills) return { key: w.key, text: w.text, title: w.text, tone: '' }
    return { key: w.key, text: w.text, title: billing(w), tone: w.service ? '' : 'warning' }
  })
  const assembly = req.assemblyCode?.trim()
  if (assembly) {
    tags.push({
      key: 'assemblyCode',
      text: assembly,
      title:
        problems?.join('\n') ??
        `Ensamble: ${assembly}${req.assemblyAllowance ? ` · capa que se corta ${assemblyMm} mm más para rectificar` : ''}`,
      tone: problems ? 'danger' : '',
    })
  }
  const remove = (tag: Tag) => {
    const next = replaceWork(req, tag.key, '')
    if (typeof next !== 'string') onChange(next)
    inputRef.current?.focus()
  }

  return (
    <div className="work-cell">
      <div
        className={`work-cell__field${invalid ? ' is-invalid' : ''}`}
        // The whole field is the box: a click between the tags puts the caret in it.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return
          e.preventDefault()
          inputRef.current?.focus()
        }}
      >
        {tags
          .filter((tag) => tag.key !== editing?.key)
          .map((tag) => (
            <span
              key={tag.key}
              className={`filter-chip filter-chip--sm${tag.tone && ` filter-chip--${tag.tone}`}`}
              title={tag.title}
            >
              {/* Off the Tab order, like the cross: the box is one stop, and Backspace and the
                assistant do both from the keyboard. */}
              <button
                type="button"
                tabIndex={-1}
                className="work-cell__tag text-truncate"
                aria-label={`Corregir ${tag.text} de la pieza ${number}`}
                onClick={() => {
                  setEditing(tag)
                  setText(tag.text)
                  setInvalid(false)
                  inputRef.current?.focus()
                }}
              >
                {tag.text}
              </button>
              <button
                type="button"
                tabIndex={-1}
                className="filter-chip-remove"
                aria-label={`Quitar ${tag.text} de la pieza ${number}`}
                onClick={() => remove(tag)}
              >
                <Icon name="close" size="sm" />
              </button>
            </span>
          ))}
        <WorkEntry
          ref={inputRef}
          className={`work-cell__box${text || !tags.length ? '' : ' is-idle'}`}
          // As wide as its text, so a long code takes a line of its own instead of hiding its start.
          style={text ? { minWidth: `min(100%, ${text.length + 1}ch)` } : undefined}
          data={{ 'data-row': row, 'data-col': col, 'data-field': 'work' }}
          aria-label={`Trabajo de taller de la pieza ${number}`}
          title="Código del taller: 2P (L), RAN 3MM, E1, DIV 2/50…"
          text={text}
          onText={(next) => {
            setText(next)
            setInvalid(false)
          }}
          req={req}
          known={known}
          services={services}
          invalid={invalid}
          container={container}
          onAdd={file}
          onBackspace={() => {
            const last = tags.at(-1)
            if (last) remove(last)
          }}
          onCancel={editing ? clear : undefined}
          onFocus={onFocus}
          onNavigate={onNavigate}
        />
      </div>
      <CButton
        size="sm"
        variant="ghost"
        color="secondary"
        type="button"
        className="p-1"
        title="Asistente de trabajos de taller"
        aria-label={`Trabajos de taller de la pieza ${number}`}
        // The box keeps the focus, so what is typed in it is filed once, here, and not on the way out.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (file(text)) onAssist()
        }}
      >
        <Icon name="add" size="sm" />
      </CButton>
    </div>
  )
}

export default WorkCell
