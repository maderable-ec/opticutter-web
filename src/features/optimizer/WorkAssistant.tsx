import { useId, useRef, useState } from 'react'
import {
  CButton,
  CButtonGroup,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CInputGroup,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { Modal, ModalTitle } from 'src/shared/components/Modal'
import { WORKSHOP_CODE_MAX_LENGTH } from 'src/shared/utils/workshopCodes'
import { nextAssemblyCode } from 'src/shared/utils/assembly'
import { fmtMoney } from 'src/shared/utils/format'
import type { AdditionalService, ServiceCharge } from 'src/features/services/types'
import type { RequirementForm } from './optimizerForm'
import {
  addWork,
  assembliesInUse,
  billWorkAs,
  knownWorks,
  recountWork,
  removeWork,
  replaceWork,
  workDoubt,
  worksInUse,
} from './pieceWork'
import { rowWorks, writtenWorks, type RowWork } from './readWork'
import type { ModalContainer } from './types'
import WorkEntry from './WorkEntry'
import {
  PERFORATION_CODE,
  USUAL_PERFORATIONS,
  perforationCode,
  sideHint,
  type WorkSide,
} from './workNotation'

interface WorkAssistantProps {
  req: RequirementForm
  // The whole despiece: the codes already used in it are offered as one click.
  rows: RequirementForm[]
  pieceLabel: string
  services: AdditionalService[]
  // What is wrong with the row's assembly, and the setting's millimetres a layer grows.
  problems?: string[]
  assemblyMm: number
  container?: ModalContainer
  // Straight to the editor, like a keystroke in the grid: there is nothing to save.
  onChange: (next: RequirementForm) => void
  onAddLayer: () => void
  onClose: () => void
}

const MAX_PICKS = 6
const PER: Record<ServiceCharge, string> = {
  count: 'cada una',
  piece: 'por pieza',
  assembly: 'por ensamble',
  manual: 'se agrega en Costos',
}
// What to offer while no service is written work: before the admin sets them up, or to a designer.
// They reach the shop as they always did.
const USUAL = ['RAN', 'DIV']
// The counts of a service billed by them that is not the perforations, which have their own buttons.
const suggested = ({ code, chargeBy }: AdditionalService): string[] =>
  chargeBy === 'count' ? ['1', '2', '3', '4'].map((n) => `${n}${code}`) : [code ?? '']

interface PerforationPickerProps {
  req: RequirementForm
  onAdd: (code: string) => void
}

// How many and on which side, with nothing to type and nothing to spell.
const PerforationPicker = ({ req, onAdd }: PerforationPickerProps) => {
  const [units, setUnits] = useState(2)
  const [side, setSide] = useState<WorkSide>('L')
  const code = perforationCode({ units, side })
  const toggle = (label: string, name: string, active: boolean, onClick: () => void) => (
    <CButton
      key={name}
      type="button"
      color="primary"
      variant={active ? undefined : 'outline'}
      active={active}
      aria-pressed={active}
      aria-label={name}
      onClick={onClick}
    >
      {label}
    </CButton>
  )
  return (
    <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
      <CButtonGroup size="sm" role="group" aria-label="Perforaciones por pieza">
        {Array.from({ length: USUAL_PERFORATIONS }, (_, i) => i + 1).map((n) =>
          toggle(String(n), `${n} por pieza`, n === units, () => setUnits(n)),
        )}
      </CButtonGroup>
      <CButtonGroup size="sm" role="group" aria-label="Lado de las perforaciones">
        {(['L', 'C'] as const).map((s) => {
          const [name, mm] = sideHint(s, req).replace('en el ', '').split(' · ')
          const label = `${name === 'largo' ? 'Largo' : 'Corto'}${mm ? ` · ${mm}` : ''}`
          return toggle(label, label, s === side, () => setSide(s))
        })}
      </CButtonGroup>
      <CButton type="button" size="sm" color="primary" onClick={() => onAdd(code)}>
        Agregar {code}
      </CButton>
    </div>
  )
}

interface UnitsInputProps {
  label: string
  units: number
  // False when the piece cannot take that count.
  onUnits: (units: number) => boolean
}

// How many each piece takes. Keeps what is typed until it is a count, so the box can be emptied to
// write another one.
const UnitsInput = ({ label, units, onUnits }: UnitsInputProps) => {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <CInputGroup size="sm" className="work-assistant__units">
      <CFormInput
        type="number"
        inputMode="numeric"
        min={1}
        max={100}
        aria-label={label}
        value={draft ?? units}
        onChange={(e) => {
          const n = Math.trunc(Number(e.target.value))
          setDraft(n >= 1 && n <= 100 && onUnits(n) ? null : e.target.value)
        }}
        onBlur={() => setDraft(null)}
      />
      <span className="input-group-text">por pieza</span>
    </CInputGroup>
  )
}

// The works of a piece with their words and prices, for the seller who does not know the codes by
// heart, and the place where a code no service reads is told which one bills it.
const WorkAssistant = ({
  req,
  rows,
  pieceLabel,
  services,
  problems,
  assemblyMm,
  container,
  onChange,
  onAddLayer,
  onClose,
}: WorkAssistantProps) => {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  // What a write gives: the row, or why it cannot be.
  const settle = (next: RequirementForm | string): boolean => {
    if (typeof next === 'string') {
      setError(`La pieza ${next}.`)
      return false
    }
    onChange(next)
    setError(null)
    return true
  }
  const add = (code: string, asIs = false) => {
    if (!code.trim()) return
    if (settle(addWork(req, code, asIs ? { services } : undefined))) setText('')
  }
  // A work already on the piece answered from its own row.
  const correct = (work: RowWork, code: string, asIs = false) =>
    settle(replaceWork(req, work.key, code, asIs ? { services } : undefined))

  const works = rowWorks(req, services)
  const catalog = writtenWorks(services)
  const used = worksInUse(rows, services)
  const has = new Set(works.map((w) => w.text))
  const picksOf = (all: string[]) =>
    [...new Set(all)].filter((code) => code && !has.has(code)).slice(0, MAX_PICKS)
  const drills = (code: string | null) => code === PERFORATION_CODE
  const groups = [
    ...(catalog.length ? [] : [{ name: 'Abisagrado', hint: '', drilled: true, picks: [] }]),
    ...catalog.map((s) => ({
      name: s.name,
      drilled: drills(s.code),
      hint: s.chargeBy === 'manual' ? PER.manual : `${fmtMoney(s.price)} ${PER[s.chargeBy]}`,
      picks: picksOf([...(used.get(String(s.id)) ?? []), ...(drills(s.code) ? [] : suggested(s))]),
    })),
    {
      name: catalog.length ? 'Sin cobro' : 'Usuales',
      hint: '',
      drilled: false,
      picks: picksOf([...(used.get('') ?? []), ...(catalog.length ? [] : USUAL)]),
    },
  ].filter((g) => g.drilled || g.picks.length > 0)
  const assemblies = [
    ...new Set([...assembliesInUse(rows), nextAssemblyCode(assembliesInUse(rows))]),
  ]
    .filter((code) => code !== req.assemblyCode?.trim())
    .slice(0, MAX_PICKS)

  const pick = (label: string, code: string, onClick: () => void) => (
    <button
      key={code}
      type="button"
      className="filter-chip filter-chip--sm filter-chip--button"
      aria-label={`${label} ${code}`}
      onClick={onClick}
    >
      {code}
    </button>
  )

  return (
    <Modal visible onClose={onClose} size="lg" alignment="center" container={container}>
      <CModalHeader>
        <ModalTitle>Trabajos de taller · {pieceLabel}</ModalTitle>
      </CModalHeader>
      <CModalBody>
        {works.length > 0 && (
          <ul className="list-unstyled d-flex flex-column gap-2 mb-3">
            {works.map((work, i) => {
              const { key, text: code, serviceId, service, units } = work
              const doubt = workDoubt(req, work)
              return (
                // By place, not by `key`: a work of an older quote changes it as it is corrected, and
                // the box being typed in would lose the caret.
                <li key={i}>
                  <div className="work-assistant__row">
                    <strong className="text-break">{code}</strong>
                    {catalog.length > 0 && (
                      <CFormSelect
                        size="sm"
                        aria-label={`Servicio que cobra ${code}`}
                        value={serviceId}
                        onChange={(e) => onChange(billWorkAs(req, key, e.target.value, units))}
                      >
                        <option value="">Sin cobro</option>
                        {catalog.map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {s.name}
                          </option>
                        ))}
                        {/* A service retired since: still the one this piece bills. */}
                        {serviceId && !catalog.some((s) => String(s.id) === serviceId) && (
                          <option value={serviceId}>{service?.name ?? 'Servicio retirado'}</option>
                        )}
                      </CFormSelect>
                    )}
                    {service?.chargeBy === 'count' && (
                      <UnitsInput
                        label={`Cuántas lleva cada pieza de ${code}`}
                        units={units}
                        onUnits={(n) => settle(recountWork(req, work, n))}
                      />
                    )}
                    <CButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      color="danger"
                      className="ms-auto"
                      aria-label={`Quitar ${code}`}
                      onClick={() => onChange(removeWork(req, key))}
                    >
                      <Icon name="delete" />
                    </CButton>
                  </div>
                  {doubt && (
                    <div className="d-flex flex-wrap align-items-center gap-1 small mt-1">
                      <span className={doubt.keep ? '' : 'text-danger'}>{doubt.ask}</span>
                      {doubt.options.map((option) =>
                        pick('Corregir a', option, () => correct(work, option)),
                      )}
                      {/* Only a service can stand behind it: with none, it is already what it will be. */}
                      {doubt.keep && service && (
                        <CButton
                          type="button"
                          size="sm"
                          color="link"
                          className="p-0"
                          onClick={() => correct(work, code, true)}
                        >
                          {doubt.keep}
                        </CButton>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <div className="work-assistant">
          <div>
            <CFormLabel htmlFor={`${id}-text`} className="mb-1">
              Agregar un trabajo
            </CFormLabel>
            <CInputGroup>
              <WorkEntry
                ref={inputRef}
                id={`${id}-text`}
                className={`form-control${error ? ' is-invalid' : ''}`}
                placeholder="2P (L), RAN 3MM, DIV 2/50…"
                text={text}
                onText={(next) => {
                  setText(next)
                  setError(null)
                }}
                req={req}
                known={knownWorks(rows, services)}
                services={services}
                invalid={!!error}
                container={container}
                onAdd={add}
              />
              <CButton
                type="button"
                color="secondary"
                variant="outline"
                disabled={!text.trim()}
                // The box keeps the focus: losing it would file the text before this does.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(text)}
              >
                Agregar
              </CButton>
            </CInputGroup>
            {error && <div className="small text-danger mt-1">{error}</div>}
            {groups.map(({ name, hint, drilled, picks }) => (
              <div key={name} className="mt-2">
                <div className="small">
                  {name} {hint && <span className="text-body-secondary">· {hint}</span>}
                </div>
                {drilled && <PerforationPicker req={req} onAdd={add} />}
                {picks.length > 0 && (
                  <div className="d-flex flex-wrap gap-1 mt-1">
                    {picks.map((code) => pick(name, code, () => add(code)))}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div>
            <CFormLabel htmlFor={`${id}-assembly`} className="mb-1">
              Ensamble
            </CFormLabel>
            <CFormInput
              id={`${id}-assembly`}
              value={req.assemblyCode ?? ''}
              maxLength={WORKSHOP_CODE_MAX_LENGTH}
              autoComplete="off"
              placeholder="E1, el mismo en todas las capas"
              invalid={!!problems}
              onChange={(e) => onChange({ ...req, assemblyCode: e.target.value })}
            />
            {assemblies.length > 0 && (
              <div className="d-flex flex-wrap gap-1 mt-1">
                {assemblies.map((code) =>
                  pick('Ensamble', code, () => onChange({ ...req, assemblyCode: code })),
                )}
              </div>
            )}
            {problems?.map((problem) => (
              <div key={problem} className="small text-danger mt-1">
                {problem}
              </div>
            ))}
            <div className="form-text">
              Cada capa es una fila con el mismo código y se corta {assemblyMm} mm más por medida,
              para rectificar.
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
          </div>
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
