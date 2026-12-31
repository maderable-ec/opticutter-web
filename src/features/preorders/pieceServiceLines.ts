// The bill's service lines that the pieces themselves carry: `2P (L)` on a row of 4 is 8 perforations
// on the bill, and nobody types that number. Mirror of the API's
// `optimizations/service_lines.py`, which counts again on every save — this is the preview, live as
// the despiece is typed. Keep the two in step.

import type { AdditionalService } from 'src/features/services/types'
import type { RequirementInput } from 'src/features/optimizer/types'
import { assemblyKey } from 'src/shared/utils/assembly'
import type { ServiceLineForm, ServiceLinesEditor } from './useServiceLines'

export type BillableRow = Pick<
  RequirementInput,
  'quantity' | 'work' | 'assemblyCode' | 'assemblyAllowance'
>

interface Assembly {
  code: string
  layers: number
  quantity: number
}

// The rows of each assembly. Its layers share their quantity, or the quote cannot be saved.
const assembliesOf = (rows: BillableRow[]): Assembly[] => {
  const byKey = new Map<string, Assembly>()
  for (const r of rows) {
    const key = r.assemblyAllowance ? assemblyKey(r.assemblyCode) : null
    if (!key) continue
    const found = byKey.get(key)
    if (found) found.layers += 1
    else byKey.set(key, { code: r.assemblyCode ?? '', layers: 1, quantity: r.quantity })
  }
  return [...byKey.values()]
}

const assemblyService = (catalog: AdditionalService[], layers: number) =>
  catalog.find((s) => s.chargeBy === 'assembly' && s.assemblyLayers === layers)

/** `service id → quantity` the cut list carries, by first appearance. */
export const pieceQuantities = (
  rows: BillableRow[],
  catalog: AdditionalService[],
): Map<string, number> => {
  const out = new Map<string, number>()
  const add = (id: string, n: number) => out.set(id, (out.get(id) ?? 0) + n)
  const byId = new Map(catalog.map((s) => [String(s.id), s]))
  for (const r of rows) {
    for (const w of r.work ?? []) {
      const id = String(w.serviceId ?? '')
      const charge = byId.get(id)?.chargeBy
      if (charge === 'count') add(id, (w.units ?? 1) * r.quantity)
      else if (charge === 'piece') add(id, r.quantity)
    }
  }
  for (const a of assembliesOf(rows)) {
    const service = assemblyService(catalog, a.layers)
    if (service) add(String(service.id), a.quantity)
  }
  return out
}

/** The lines with the pieces' own counted off the cut list. A marked line keeps its price; with none
 * marked the seller's line of that service becomes it, so it is never billed twice; with none at all
 * one is added at the catalog's price. Every other line is the seller's. */
export const withPieceLines = (
  lines: ServiceLineForm[],
  rows: BillableRow[],
  catalog: AdditionalService[],
): ServiceLineForm[] => {
  const due = pieceQuantities(rows, catalog)
  const marked = new Set(lines.filter((l) => l.fromPieces).map((l) => l.serviceId))
  const out: ServiceLineForm[] = []
  for (const line of lines) {
    const quantity = due.get(line.serviceId)
    if (quantity !== undefined && (line.fromPieces || !marked.has(line.serviceId))) {
      due.delete(line.serviceId)
      out.push({ ...line, quantity, fromPieces: true })
    } else if (!line.fromPieces) {
      out.push(line)
    }
  }
  for (const [serviceId, quantity] of due) {
    const service = catalog.find((s) => String(s.id) === serviceId)
    if (!service) continue
    out.push({
      uid: `pieces-${serviceId}`,
      serviceId,
      name: service.name,
      unitPrice: service.price,
      quantity,
      fromPieces: true,
    })
  }
  return out
}

/** The editor of the lines, showing the pieces' own among them. Typing the price of one the editor
 * does not hold yet puts the list there as it is shown: alone, it would jump over the others with
 * the caret in it. Untouched while the catalog has not loaded. */
export const withPieces = (
  editor: ServiceLinesEditor,
  rows: BillableRow[],
  catalog: AdditionalService[] | undefined,
): ServiceLinesEditor => {
  if (!catalog) return editor
  const lines = withPieceLines(editor.lines, rows, catalog)
  return {
    ...editor,
    lines,
    update: (uid, field, value) => {
      if (editor.lines.some((l) => l.uid === uid)) editor.update(uid, field, value)
      else editor.set(lines.map((l) => (l.uid === uid ? { ...l, [field]: value } : l)))
    },
  }
}

/** What the shop will do that no line charges: a text no service reads, or an assembly of a number of
 * layers none glues. Empty until some service is work at all: nothing was meant to bill itself. */
export const unbilledWorks = (rows: BillableRow[], catalog: AdditionalService[]): string[] => {
  const works = catalog.filter((s) => s.createsWork)
  const texts = works.some((s) => s.code)
    ? rows.flatMap((r) => (r.work ?? []).filter((w) => !w.serviceId).map((w) => w.text))
    : []
  const assemblies = works.some((s) => s.chargeBy === 'assembly')
    ? assembliesOf(rows)
        .filter((a) => !assemblyService(catalog, a.layers))
        .map((a) => `${a.code} (${a.layers} capas)`)
    : []
  return [...new Set([...texts, ...assemblies])]
}
