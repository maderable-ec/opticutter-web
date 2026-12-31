import { describe, expect, it } from 'vitest'
import type { AdditionalService, ServiceCharge } from 'src/features/services/types'
import type { WorkshopCodeField } from 'src/shared/utils/workshopCodes'
import { emptyRequirement } from './optimizerForm'
import { isAssemblyCode, readWork, rowWorkLine, rowWorks } from './readWork'

// Every distinct code the shop had written by December 2026, under the work it really is. That is not
// always the column it was typed in: ten rows had an assembly (`TURA ENSAM`) written under División.
const REAL: Record<WorkshopCodeField, string[]> = {
  hingingCode: [
    ...['2P (C)', '2P (L)', '2P (L) A 10CM', '2P L', '2P(C)', '2P(L)', '2p (C)', '2p (l)'],
    ...['3P (L)', '3P(L)', '3p (l)', '4P (L)', '4P(L)', 'P2 (L)', 'P3 (L)', 'P4 (L)', '2PC'],
  ],
  groovingCode: ['2PIEZAS RAN 3MM A 1,5', 'FILO 45°', 'R4/15MM P8', 'R6MM/20MM', 'Ran R4/15MM P8'],
  assemblyCode: [
    ...['30MM', '30mm', '36MM', 'E 30mm', 'E1', 'E2', 'E3', 'ENS  36MM 1', 'ENS 30MM', 'ENS 36MM'],
    ...['ENS L-30MM', 'ENS L=30MM', 'ENS-30MM', 'ENS1 30MM', 'ENS2 30MM', 'ENS3 30MM', 'ENSAM'],
    ...['ENSAM 30MM', 'ENSAM 36MM', 'ENSAM CON TIRAS', 'ENSAMB 30MM', 'ENSAMBL 30MM', 'ENSAMBLE'],
    ...['ENSAMBLE  30MM', 'ENSAMBLE 30MM', 'En 30mm', 'Ens 30mm', 'TIRA ENSAM', 'TIRA ENSAMB'],
    ...['ENSAMB 30MM TIRAS', 'TURA ENSAM'],
  ],
  divisionCode: [
    ...['1-53 1-55', '1-63 1-35', '1/35MM 1/50MM', '1/35MM 1/60MM', '1/50 1/35', '1/60 1/35'],
    ...['2/35MM', '2/45mm', '2/50MM', '2/50mm', '2/60MM', '5/50MM', 'DIV 1/50 1/35'],
    ...['DIV 1/55 1/35', 'DIV 1/70 1/35', 'DIV 1/85 1/35', 'DIV 2 DE 50MM', 'DIV 2/35MM'],
    ...['DIV 2/45MM', 'DIV 2/50', 'DIV 2/55MM', 'DIV 2=3CM', 'DIV EN 1 DE 3.7 CM 1C CD'],
    ...['DIV EN 10CM', 'DIV EN 3,5', 'DIV EN 3,5CM', 'DIV EN 3,5CM(1L CS) Y 5,5CM', 'DIV EN 3CM'],
    ...['DIV EN 4,2CMM', 'DIV EN 4CM', 'DIV EN 5.5CM Y 3.5CM 1L CS', 'DIV EN 5.6CM', 'DIV EN 5CM'],
    ...['DIV EN 6CM', 'DIV EN 8CM', 'DIV EN 9CM Y EN 5CM', 'DIV EN CM', 'DIV2-35MM'],
  ],
}

const service = (
  id: number,
  code: string | null,
  chargeBy: ServiceCharge,
  overrides: Partial<AdditionalService> = {},
): AdditionalService => ({
  id: String(id),
  name: `Servicio ${id}`,
  price: 1,
  isActive: true,
  createsWork: true,
  code,
  chargeBy,
  assemblyLayers: null,
  ...overrides,
})

const HINGE = service(1, 'P', 'count')
const GROOVE = service(6, 'RAN', 'piece')
const DIVIDE = service(7, 'DIV', 'piece')
const GLUE = service(3, null, 'assembly', { assemblyLayers: 2 })
const SAW = service(5, null, 'manual', { createsWork: false })
const CATALOG = [SAW, HINGE, GLUE, GROOVE, DIVIDE]

const read = (text: string, catalog = CATALOG) => {
  const found = readWork(text, catalog)
  return found && [Number(found.service.id), found.units]
}

describe('readWork', () => {
  it('reads every perforation the shop wrote, with its count', () => {
    expect(REAL.hingingCode.map((text) => read(text))).toEqual(
      REAL.hingingCode.map((text) => [1, Number(/\d/.exec(text)?.[0])]),
    )
  })

  it.each([
    ['divisionCode' as const, 7],
    ['groovingCode' as const, 6],
  ])('bills every real %s by the piece', (field, id) => {
    // A bevel is no groove: it is the one text of that column nothing reads.
    const texts = REAL[field].filter((text) => text !== 'FILO 45°')
    expect(texts.filter((text) => read(text)?.join() !== `${id},1`)).toEqual([])
  })

  it('leaves the assemblies to their own rule', () => {
    expect(REAL.assemblyCode.filter((text) => !isAssemblyCode(text))).toEqual([])
    expect(REAL.assemblyCode.filter((text) => read(text))).toEqual([])
  })

  // Billing the wrong service is worse than billing none: these say so on the tag.
  it.each([
    'FILO 45°',
    '558',
    'MF:240X210',
    '1L CD 1 CS',
    'B2',
    '',
    '   ',
    'P',
    'PERF',
    '0P',
    '500P',
  ])('does not guess «%s»', (text) => expect(read(text)).toBeNull())

  it('reads nothing off a service that is not the shop’s work, or is retired', () => {
    const only = (overrides: Partial<AdditionalService>) => [service(1, 'P', 'count', overrides)]
    expect(read('2P (L)', only({ createsWork: false }))).toBeNull()
    expect(read('2P (L)', only({ isActive: false }))).toBeNull()
    expect(read('2P (L)', [])).toBeNull()
  })

  it('reads a service nobody had thought of by its code', () => {
    const lock = service(9, 'CERR', 'count')
    const plane = service(8, 'CEP', 'piece')
    const catalog = [...CATALOG, plane, lock]
    expect(read('2 CERR', catalog)).toEqual([9, 2])
    expect(read('cep 45°', catalog)).toEqual([8, 1])
    // A one-letter code is a word of its own, never the start of another.
    expect(read('PULIDO', [service(8, 'P', 'piece')])).toBeNull()
  })
})

const row = (overrides = {}) => ({ ...emptyRequirement('m1'), ...overrides })

describe('rowWorks', () => {
  it('joins the codes of an older quote and the list, as today’s catalog reads them', () => {
    const r = row({
      hingingCode: '2P (L)',
      divisionCode: 'FILO 45°',
      work: [
        { text: 'RAN 3MM', serviceId: '', units: 1 },
        // Told by hand which service it is: its text no longer matters.
        { text: 'BISAGRA OCULTA', serviceId: '1', units: 3 },
        { text: 'Z', serviceId: '99', units: 1 },
      ],
      assemblyCode: 'E1',
    })
    const seen = rowWorks(r, CATALOG).map((w) => [w.key, w.serviceId, w.service?.id, w.units])
    expect(seen).toEqual([
      ['hingingCode', '1', '1', 2],
      ['divisionCode', '', undefined, 1],
      [0, '6', '6', 1],
      [1, '1', '1', 3],
      [2, '99', undefined, 1],
    ])
    expect(rowWorkLine(r)).toBe(
      'RAN 3MM · BISAGRA OCULTA · Z · Abis 2P (L) · Ens E1 · Div FILO 45°',
    )
  })

  it('bills the count the text says, whatever was stored with it', () => {
    const work = [{ text: '2P (L)', serviceId: '1', units: 3 }]
    expect(rowWorks(row({ work }), CATALOG)[0]).toMatchObject({ text: '2P (L)', units: 2 })
  })

  it('reads a row from before the list', () => {
    const old = { ...row({ hingingCode: '3P (L)' }), work: undefined }
    expect(rowWorks(old as unknown as ReturnType<typeof row>, CATALOG)).toHaveLength(1)
  })
})
