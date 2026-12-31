import { describe, expect, it, vi } from 'vitest'
import type { AdditionalService, ServiceCharge } from 'src/features/services/types'
import {
  pieceQuantities,
  unbilledWorks,
  withPieceLines,
  withPieces,
  type BillableRow,
} from './pieceServiceLines'
import { buildServiceLines, serviceLineFromApi } from './useServiceLines'
import type { ServiceLineForm, ServiceLinesEditor } from './useServiceLines'

// The same cases as the API's `tests/unit/test_service_lines.py`: the preview has to say what the
// save will.
const service = (
  id: number,
  name: string,
  price: number,
  chargeBy: ServiceCharge,
  code: string | null = null,
  assemblyLayers: number | null = null,
): AdditionalService => ({
  id: String(id),
  name,
  price,
  isActive: true,
  createsWork: chargeBy !== 'manual',
  code,
  chargeBy,
  assemblyLayers,
})
const [HINGE, GROOVE, GLUE2, GLUE3, SAW] = [1, 6, 3, 2, 5]
const CATALOG = [
  service(HINGE, 'Abisagrado', 0.25, 'count', 'P'),
  service(GROOVE, 'RANURADO', 2, 'piece', 'RAN'),
  service(GLUE2, 'Ensamble 2 piezas', 5, 'assembly', null, 2),
  service(GLUE3, 'Ensamble 3 piezas', 7, 'assembly', null, 3),
  service(SAW, 'CORTE DE TABLERO', 1, 'manual'),
]

type Work = [serviceId: number | null, text: string, units: number]
const row = (quantity = 1, work: Work[] = [], ens?: string): BillableRow => ({
  quantity,
  work: work.map(([serviceId, text, units]) => ({ serviceId, text, units })),
  ...(ens ? { assemblyCode: ens, assemblyAllowance: true } : {}),
})
const line = (serviceId: number, over: Partial<ServiceLineForm> = {}): ServiceLineForm => ({
  uid: `s${serviceId}-${over.quantity ?? 1}`,
  serviceId: String(serviceId),
  name: 'x',
  unitPrice: 9,
  quantity: 1,
  fromPieces: false,
  ...over,
})
const seen = (lines: ServiceLineForm[]) =>
  lines.map((l) => [Number(l.serviceId), l.quantity, l.unitPrice, l.fromPieces])

describe('pieceQuantities', () => {
  it.each<[string, BillableRow[], Record<number, number>]>([
    [
      'the count times the pieces',
      [row(4, [[HINGE, '2P', 2]]), row(2, [[HINGE, '3P', 3]])],
      { 1: 14 },
    ],
    ['a groove per piece, whatever its units', [row(15, [[GROOVE, 'RAN 3MM', 4]])], { 6: 15 }],
    [
      'two works of one row',
      [
        row(2, [
          [HINGE, '2P', 2],
          [GROOVE, 'RAN', 1],
        ]),
      ],
      { 1: 4, 6: 2 },
    ],
    ['two layers once, by a normalized code', [row(3, [], 'E1'), row(3, [], 'e 1')], { 3: 3 }],
    ['three layers', [row(1, [], 'E1'), row(1, [], 'E1'), row(1, [], 'E1')], { 2: 1 }],
    ['nothing for layers no service glues', Array.from({ length: 4 }, () => row(1, [], 'E1')), {}],
    [
      'nothing without a service of its own',
      [
        row(2, [
          [null, 'F', 1],
          [99, 'Z', 1],
          [SAW, 'C', 1],
        ]),
      ],
      {},
    ],
    [
      'nothing for a code from before the rule',
      [
        { quantity: 1, assemblyCode: 'E1' },
        { quantity: 1, assemblyCode: 'E1' },
      ],
      {},
    ],
  ])('bills %s', (_name, rows, expected) => {
    expect(Object.fromEntries(pieceQuantities(rows, CATALOG))).toEqual(expected)
  })
})

describe('withPieceLines', () => {
  const hinged = [row(4, [[HINGE, '2P', 2]])]

  it('adds a missing line at the catalog price', () => {
    const lines = withPieceLines([line(SAW)], hinged, CATALOG)
    expect(seen(lines)).toEqual([
      [SAW, 1, 9, false],
      [HINGE, 8, 0.25, true],
    ])
    expect(lines[1]?.name).toBe('Abisagrado')
  })

  it('takes the quantity off the pieces and leaves the price to the seller', () => {
    const sent = [line(HINGE, { unitPrice: 0, fromPieces: true })]
    expect(seen(withPieceLines(sent, hinged, CATALOG))).toEqual([[HINGE, 8, 0, true]])
  })

  it('turns a line typed by hand into the pieces’ own instead of billing twice', () => {
    const rows = [row(2, [], 'E1'), row(2, [], 'E1')]
    const lines = withPieceLines([line(GLUE2, { unitPrice: 3.75 })], rows, CATALOG)
    expect(seen(lines)).toEqual([[GLUE2, 2, 3.75, true]])
  })

  it('leaves a second line of the service to the seller, whichever comes first', () => {
    const own = line(HINGE, { quantity: 3 })
    const counted = line(HINGE, { quantity: 5, fromPieces: true })
    for (const sent of [
      [own, counted],
      [counted, own],
    ]) {
      const lines = withPieceLines(sent, hinged, CATALOG)
      expect(lines.filter((l) => !l.fromPieces)).toEqual([own])
      expect(seen(lines.filter((l) => l.fromPieces))).toEqual([[HINGE, 8, 9, true]])
    }
  })

  it('drops the line with its work', () => {
    const sent = [line(HINGE, { fromPieces: true }), line(SAW)]
    expect(seen(withPieceLines(sent, [row()], CATALOG))).toEqual([[SAW, 1, 9, false]])
  })
})

describe('withPieces', () => {
  const editor = (lines: ServiceLineForm[]): ServiceLinesEditor => ({
    lines,
    set: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  })

  it('keeps a derived line’s first price by putting it in the editor', () => {
    const base = editor([line(SAW)])
    const view = withPieces(base, [row(4, [[HINGE, '2P', 2]])], CATALOG)
    const derived = view.lines[1]
    view.update(derived?.uid ?? '', 'unitPrice', '0')
    expect(base.set).toHaveBeenCalledWith([line(SAW), { ...derived, unitPrice: '0' }])
    view.update(line(SAW).uid, 'quantity', '2')
    expect(base.update).toHaveBeenCalledWith(line(SAW).uid, 'quantity', '2')
  })

  it('leaves the editor alone until the catalog loads', () => {
    const base = editor([line(HINGE, { fromPieces: true })])
    expect(withPieces(base, [], undefined)).toBe(base)
  })
})

describe('unbilledWorks', () => {
  const rows = [
    row(1, [[null, 'FILO 45°', 1]]),
    ...Array.from({ length: 4 }, () => row(1, [], 'E1')),
  ]

  it('names what the shop will do for nothing, once', () => {
    expect(unbilledWorks([...rows, ...rows.slice(0, 1)], CATALOG)).toEqual([
      'FILO 45°',
      'E1 (4 capas)',
    ])
  })

  it('says nothing while no service is the shop’s work', () => {
    const plain = CATALOG.map((s) => ({
      ...s,
      createsWork: false,
      code: null,
      chargeBy: 'manual' as const,
    }))
    expect(unbilledWorks(rows, plain)).toEqual([])
  })
})

it('sends the mark back, and only when it is one', () => {
  const api = { serviceId: 1, name: 'Abisagrado', unitPrice: 0.25, quantity: 8 }
  const sent = buildServiceLines([
    serviceLineFromApi({ ...api, fromPieces: true }),
    serviceLineFromApi(api),
  ])
  expect(sent.map((l) => l.fromPieces)).toEqual([true, undefined])
})
