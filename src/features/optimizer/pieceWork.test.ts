import { describe, expect, it } from 'vitest'
import type { WorkshopCodeField } from 'src/shared/utils/workshopCodes'
import { emptyRequirement } from './optimizerForm'
import { codesInUse, withWork, withWorkOf, workFieldOf, workTags } from './pieceWork'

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

describe('workFieldOf', () => {
  it.each(Object.entries(REAL))('reads the real %s texts', (field, codes) => {
    expect(codes.filter((code) => workFieldOf(code) !== field)).toEqual([])
  })

  // Asked rather than guessed: a bare number, a final measure, and an edge typed in the wrong box.
  it.each(['558', 'MF:240X210', 'MF:410X240', '1L CD 1 CS', 'B2', '', '   '])(
    'does not guess «%s»',
    (text) => expect(workFieldOf(text)).toBeNull(),
  )
})

const row = (overrides = {}) => ({ ...emptyRequirement('m1'), ...overrides })

describe('withWork', () => {
  it('writes the code as typed, and leaves the other works alone', () => {
    const next = withWork(row({ divisionCode: 'DIV 2/50' }), 'hingingCode', ' 2P (L) ')
    expect([next.hingingCode, next.divisionCode]).toEqual(['2P (L)', 'DIV 2/50'])
    expect(next.assemblyAllowance).toBe(false)
  })

  it('marks the row as a layer when the work is an ensamble, and unmarks it when it goes', () => {
    const layer = withWork(row(), 'assemblyCode', 'E1')
    expect(layer.assemblyAllowance).toBe(true)
    expect(withWork(layer, 'assemblyCode', '').assemblyAllowance).toBe(false)
  })
})

describe('withWorkOf', () => {
  it('copies the whole cell, blanks included', () => {
    const src = row({ hingingCode: '2P (L)' })
    const next = withWorkOf(row({ groovingCode: 'RAN 3MM', assemblyCode: 'E1' }), src)
    expect(workTags(next).map((t) => t.code)).toEqual(['2P (L)'])
    expect(next.assemblyAllowance).toBe(false)
  })

  it('does not mark a row from before the assembly rule that already has that code', () => {
    const old = { assemblyCode: 'E1', assemblyAllowance: false }
    expect(withWorkOf(row(old), row(old)).assemblyAllowance).toBe(false)
    expect(withWorkOf(row(), row(old)).assemblyAllowance).toBe(true)
  })
})

describe('codesInUse', () => {
  it('lists each code once, in order, skipping the blanks', () => {
    const rows = ['E1', '', 'E2', ' E1 '].map((assemblyCode) => row({ assemblyCode }))
    expect(codesInUse(rows, 'assemblyCode')).toEqual(['E1', 'E2'])
  })
})
