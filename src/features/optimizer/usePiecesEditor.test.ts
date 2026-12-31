import { describe, expect, it } from 'vitest'
import { emptyRequirement, sidesFromNotation } from './optimizerForm'
import type { RequirementForm } from './optimizerForm'
import {
  applyField,
  pasteCopiedRows,
  pasteNotice,
  skippedFillMessage,
  writePasted,
} from './usePiecesEditor'

const piece = (canto: string, special: ('left' | 'right' | 'top' | 'bottom')[] = []) =>
  ({
    ...emptyRequirement('m1'),
    edgeBanding: { productId: '7', sides: sidesFromNotation(canto), bandType: '' },
    specialEdges: special.map((side) => ({ side, productId: '9' })),
  }) satisfies RequirementForm

// A fill reaches each row through `applyField`: a row whose Canto and special edges would share a
// side refuses the value (null) and the fill leaves it as it was.
describe('applyField', () => {
  it('copies a Canto, re-seating the row special edges around it', () => {
    const next = applyField(piece('—', ['left']), piece('1L1C'), 'edgeBandingSides')
    expect(next?.edgeBanding.sides).toEqual(sidesFromNotation('1L1C'))
    expect(next?.specialEdges).toEqual([{ side: 'right', productId: '9' }])
  })

  it('refuses a Canto that leaves no side for a special edge of the row', () => {
    expect(applyField(piece('1L', ['right']), piece('4L'), 'edgeBandingSides')).toBeNull()
    expect(applyField(piece('1L', ['right']), piece('2L'), 'edgeBanding')).toBeNull()
  })

  it('copies special edges onto the sides the row Canto leaves bare', () => {
    const next = applyField(piece('1L'), piece('—', ['left']), 'specialEdges')
    expect(next?.specialEdges).toEqual([{ side: 'right', productId: '9' }])
    expect(applyField(piece('2L'), piece('—', ['left']), 'specialEdges')).toBeNull()
  })
})

describe('skippedFillMessage', () => {
  it('says nothing when every row took the value, and which column did not otherwise', () => {
    expect(skippedFillMessage('edgeBandingSides', 0)).toBeNull()
    expect(skippedFillMessage('edgeBandingSides', 2)).toContain('No se igualó el Canto en 2 piezas')
    expect(skippedFillMessage('specialEdges', 1)).toContain(
      'No se igualaron los cantos especiales en 1 pieza',
    )
  })
})

// Ctrl+V of a copied cell: the fill's own rules, onto any rows (they need not be next to each other,
// nor in the same material).
describe('pasteCopiedRows', () => {
  const tapacanto = (productId: string, canto = '1L') => ({
    ...piece(canto),
    edgeBanding: { productId, sides: sidesFromNotation(canto), bandType: 'Hard' as const },
  })

  it('writes a tapacanto and its type onto the target rows only', () => {
    const rows = [tapacanto('7'), piece('2L'), piece('1C'), { ...piece('1L'), materialUid: 'm2' }]
    const copied = { field: 'edgeBandingProductId' as const, src: tapacanto('42') }
    const { next, skipped, noCanto } = pasteCopiedRows(rows, copied, [1, 3])
    expect(next.map((r) => r.edgeBanding.productId)).toEqual(['7', '42', '7', '42'])
    expect(next[1]?.edgeBanding.bandType).toBe('Hard')
    expect(next[0]).toBe(rows[0])
    expect([skipped, noCanto]).toEqual([0, 0])
  })

  it('leaves the tapacanto cell of a row with no canto empty, and counts it', () => {
    const rows = [piece('—'), piece('2L')]
    const copied = { field: 'edgeBandingProductId' as const, src: tapacanto('42') }
    const { next, noCanto } = pasteCopiedRows(rows, copied, [0, 1])
    expect(next[0]?.edgeBanding.productId).toBe('7')
    expect(next[1]?.edgeBanding.productId).toBe('42')
    expect(noCanto).toBe(1)
  })

  it('counts the rows whose special edges leave no room for a copied Canto', () => {
    const rows = [piece('1L', ['right']), piece('—')]
    const copied = { field: 'edgeBandingSides' as const, src: piece('4L') }
    const { next, skipped } = pasteCopiedRows(rows, copied, [0, 1])
    expect(next[0]).toBe(rows[0])
    expect(next[1]?.edgeBanding.sides).toEqual(sidesFromNotation('4L'))
    expect(skipped).toBe(1)
  })
})

describe('pasteNotice', () => {
  it('says nothing when the paste reached every row', () => {
    expect(pasteNotice('edgeBandingProductId', 0, 0)).toBeNull()
  })

  it('names the rows left without a tapacanto because they have no canto', () => {
    expect(pasteNotice('edgeBandingProductId', 0, 2)).toBe(
      '2 piezas sin canto quedaron sin tapacanto',
    )
  })
})

// «Taller» is one column: a paste adds each code to the works of its row, or names its assembly.
describe('writePasted', () => {
  it('adds a workshop code beside the others the row has', () => {
    const hinged = writePasted(piece('—'), 'work', ' 2P (L) ')
    const both = writePasted(hinged, 'work', 'DIV 2/50')
    expect(both.work.map((w) => w.text)).toEqual(['2P (L)', 'DIV 2/50'])
    expect(writePasted(piece('—'), 'work', 'E1').assemblyAllowance).toBe(true)
    const several = writePasted(piece('—'), 'work', 'E1 p2 l + ran3mm')
    expect(several.assemblyCode).toBe('E1')
    expect(several.work.map((w) => w.text)).toEqual(['2P (L)', 'RAN 3MM'])
  })

  it('leaves the row alone when it already has that work', () => {
    const row = writePasted(piece('—'), 'work', '2P (L)')
    expect(writePasted(row, 'work', '2p (l)')).toBe(row)
  })

  it('keeps a label as text and reads a measure with a decimal comma', () => {
    expect(writePasted(piece('—'), 'label', '02').label).toBe('02')
    expect(writePasted(piece('—'), 'height', '720,5').height).toBe(720.5)
  })
})
