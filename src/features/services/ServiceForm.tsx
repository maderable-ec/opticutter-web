import { useId, useState, type FormEvent } from 'react'
import {
  CButton,
  CCol,
  CForm,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormSwitch,
  CModalBody,
  CModalFooter,
  CRow,
} from '@coreui/react'

import { ApiError } from 'src/shared/api/types'
import FieldError from 'src/shared/components/FieldError'
import type { AdditionalService, AdditionalServicePayload, ServiceCharge } from './types'
import Spinner from 'src/shared/components/Spinner'

interface FormState {
  name: string
  price: number | string
  isActive: boolean
  createsWork: boolean
  code: string
  chargeBy: ServiceCharge
  assemblyLayers: number | string
}

// How a work turns the cut list into a quantity on the bill.
const CHARGES: { value: ServiceCharge; label: string; hint: string }[] = [
  {
    value: 'count',
    label: 'Por la cantidad del código',
    hint: 'El número del código por las piezas: 2P (L) en 4 piezas cobra 8.',
  },
  { value: 'piece', label: 'Por pieza', hint: 'Una vez por cada pieza que lo lleva.' },
  {
    value: 'assembly',
    label: 'Por ensamble',
    hint: 'Una vez por cada pieza ensamblada con ese número de capas.',
  },
  {
    value: 'manual',
    label: 'No se cobra solo',
    hint: 'Llega al taller; el cobro se agrega a mano en Costos.',
  },
]

const mapServerErrors = (error: Error | null): Record<string, string> => {
  if (!(error instanceof ApiError)) return {}
  const out: Record<string, string> = {}
  for (const e of error.errors) {
    if (e.field) out[e.field.replace(/^body\./, '')] = e.message
    else if (e.code === 'CONFLICT') out.name = e.message
  }
  return out
}

interface ServiceFormProps {
  service: AdditionalService | null
  onSubmit: (data: AdditionalServicePayload) => void
  onCancel: () => void
  isSubmitting: boolean
  error: Error | null
}

const ServiceForm = ({ service, onSubmit, onCancel, isSubmitting, error }: ServiceFormProps) => {
  const [form, setForm] = useState<FormState>({
    name: service?.name ?? '',
    price: service?.price ?? '',
    isActive: service?.isActive ?? true,
    createsWork: service?.createsWork ?? false,
    code: service?.code ?? '',
    chargeBy: service?.chargeBy ?? 'manual',
    assemblyLayers: service?.assemblyLayers ?? 2,
  })

  // Each label names its field, for a screen reader and for the tap on the label itself.
  const id = useId()
  const fieldErrors = mapServerErrors(error)
  const hasGenericError = error && Object.keys(fieldErrors).length === 0
  const byAssembly = form.chargeBy === 'assembly'

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const { createsWork } = form
    onSubmit({
      name: form.name,
      price: Number(form.price),
      isActive: form.isActive,
      createsWork,
      // Only what applies: an assembly is named by its Ens code, not by one of its own.
      code: createsWork && !byAssembly ? form.code.trim() : null,
      chargeBy: createsWork ? form.chargeBy : 'manual',
      assemblyLayers: createsWork && byAssembly ? Number(form.assemblyLayers) : null,
    })
  }

  return (
    <CForm onSubmit={handleSubmit} className="d-flex flex-column overflow-hidden">
      <CModalBody>
        <CRow className="g-3">
          <CCol xs={12}>
            <CFormLabel htmlFor={`${id}-name`}>
              Nombre <span className="text-danger">*</span>
            </CFormLabel>
            <CFormInput
              id={`${id}-name`}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              required
              maxLength={128}
              placeholder="Ej: Perforación"
            />
            <FieldError name="name" errors={fieldErrors} />
          </CCol>
          <CCol xs={12}>
            <CFormLabel htmlFor={`${id}-price`}>
              Precio por defecto (IVA incluido) <span className="text-danger">*</span>
            </CFormLabel>
            <CFormInput
              id={`${id}-price`}
              type="number"
              inputMode="decimal"
              value={form.price}
              onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
              required
              min={0}
              step="0.01"
              placeholder="0.00"
            />
            <FieldError name="price" errors={fieldErrors} />
          </CCol>
          <CCol xs={12}>
            <CFormSwitch
              id={`${id}-work`}
              label="Genera trabajo en el taller"
              checked={form.createsWork}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  createsWork: e.target.checked,
                  // The usual one, rather than a work that bills nothing.
                  chargeBy: e.target.checked && f.chargeBy === 'manual' ? 'piece' : f.chargeBy,
                }))
              }
            />
            <div className="form-text">
              {form.createsWork
                ? 'Se escribe en «Taller» del despiece, llega al taller con la pieza y se cobra solo.'
                : 'Solo se cobra: el vendedor lo agrega en Costos.'}
            </div>
          </CCol>
          {form.createsWork && (
            <>
              <CCol xs={12} sm={7}>
                <CFormLabel htmlFor={`${id}-charge`}>Forma de cobro</CFormLabel>
                <CFormSelect
                  id={`${id}-charge`}
                  value={form.chargeBy}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, chargeBy: e.target.value as ServiceCharge }))
                  }
                  options={CHARGES.map(({ value, label }) => ({ value, label }))}
                />
                <div className="form-text">
                  {CHARGES.find((c) => c.value === form.chargeBy)?.hint}
                </div>
                <FieldError name="chargeBy" errors={fieldErrors} />
              </CCol>
              <CCol xs={12} sm={5}>
                {byAssembly ? (
                  <>
                    <CFormLabel htmlFor={`${id}-layers`}>
                      Capas <span className="text-danger">*</span>
                    </CFormLabel>
                    <CFormInput
                      id={`${id}-layers`}
                      type="number"
                      inputMode="numeric"
                      value={form.assemblyLayers}
                      onChange={(e) => setForm((f) => ({ ...f, assemblyLayers: e.target.value }))}
                      required
                      min={2}
                      max={6}
                    />
                    <FieldError name="assemblyLayers" errors={fieldErrors} />
                  </>
                ) : (
                  <>
                    <CFormLabel htmlFor={`${id}-code`}>
                      Código <span className="text-danger">*</span>
                    </CFormLabel>
                    <CFormInput
                      id={`${id}-code`}
                      value={form.code}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))
                      }
                      required
                      maxLength={8}
                      pattern="[A-ZÑ]+"
                      title="Solo letras, sin espacios"
                      autoComplete="off"
                      placeholder={form.chargeBy === 'count' ? 'Ej: P' : 'Ej: RAN'}
                    />
                    <div className="form-text">Lo que escribe el vendedor, solo letras.</div>
                    <FieldError name="code" errors={fieldErrors} />
                  </>
                )}
              </CCol>
            </>
          )}
          <CCol xs={12}>
            <CFormSwitch
              id={`${id}-active`}
              label="Activo"
              checked={form.isActive}
              onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
            />
          </CCol>
          {hasGenericError && (
            <CCol xs={12}>
              <div className="text-danger small">
                {error?.message || 'Error al guardar. Intente nuevamente.'}
              </div>
            </CCol>
          )}
        </CRow>
      </CModalBody>
      <CModalFooter>
        <CButton color="secondary" variant="outline" type="button" onClick={onCancel}>
          Cancelar
        </CButton>
        <CButton color="primary" type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Spinner size="sm" /> : 'Guardar'}
        </CButton>
      </CModalFooter>
    </CForm>
  )
}

export default ServiceForm
