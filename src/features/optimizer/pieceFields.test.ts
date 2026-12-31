import { describe, expect, it } from 'vitest'
import type { EdgeBandingProduct } from 'src/features/products/types'
import { DEFAULT_CUT_RULES } from 'src/shared/utils/cutRules'
import { emptyRequirement, sidesFromNotation } from './optimizerForm'
import type { EdgeBandingForm, RequirementForm } from './optimizerForm'
import {
  bandingLookup,
  cantoOptions,
  hasHardCut,
  pieceCutSize,
  pieceReadout,
  sideChoice,
  sideOptions,
  tapacantoOptions,
  tapeShortName,
  withBandTypeToggle,
  withBandingProduct,
  withCanto,
  withCantoNotation,
  withSideChoice,
} from './pieceFields'

const tape = (id: string, alias: string, bandType: 'Soft' | 'Hard'): EdgeBandingProduct => ({
  id,
  code: `TC-${id}`,
  name: `TAPACANTO ${alias} 19X0.45MM`,
  price: 0.5,
  priceWithTax: 0.58,
  isActive: true,
  alias,
  type: 'edge_banding',
  attributes: { bandType, width: 19, thickness: 0.45 },
})

// The board's coordinated list (narrowest first, as the API sorts it) and the whole catalogue.
const COORD = [tape('1', 'BLN', 'Soft'), tape('2', 'BLN', 'Hard')]
const CATALOG = [...COORD, tape('3', 'CHM', 'Soft'), tape('4', 'CHM', 'Hard')]
const BY_ID = bandingLookup(COORD, CATALOG)
// The default millimetres per hard side (the setting, `shared/utils/cutRules.ts`).
const MM = DEFAULT_CUT_RULES.hardEdgeCutMm

const banding = (over: Partial<EdgeBandingForm> = {}): EdgeBandingForm => ({
  productId: '',
  sides: sidesFromNotation('—'),
  bandType: '',
  ...over,
})

describe('tapacantoOptions', () => {
  it('offers the coordinated tapes of the type on screen, without the TAPACANTO prefix', () => {
    const options = tapacantoOptions(banding(), 'Hard', COORD, CATALOG, BY_ID)
    expect(options.map((o) => o.value)).toEqual(['', '2'])
    expect(options[1]).toEqual({ value: '2', label: 'BLN 19X0.45MM', sublabel: 'TC-2' })
  })

  it('falls back to the whole catalogue when the board coordinates none', () => {
    const options = tapacantoOptions(banding(), '', [], CATALOG, BY_ID)
    expect(options.map((o) => o.value)).toEqual(['', '1', '2', '3', '4'])
  })

  it('keeps a tape picked from the full catalogue in the list', () => {
    const options = tapacantoOptions(banding({ productId: '3' }), 'Soft', COORD, CATALOG, BY_ID)
    expect(options.map((o) => o.value)).toEqual(['', '1', '3'])
  })

  it('offers the tapes other rows already use, after the coordinated ones and of the same type', () => {
    const options = tapacantoOptions(banding(), 'Soft', COORD, CATALOG, BY_ID, ['3', '4', '1'])
    expect(options.map((o) => o.value)).toEqual(['', '1', '3'])
    expect(options[2]).toEqual({ value: '3', label: 'CHM 19X0.45MM', sublabel: 'TC-3 · en uso' })
  })

  it('offers every tape in use when the type is not stated, and skips one it does not know', () => {
    const options = tapacantoOptions(banding(), '', COORD, CATALOG, BY_ID, ['4', '99'])
    expect(options.map((o) => o.value)).toEqual(['', '1', '2', '4'])
  })
})

describe('withCantoNotation', () => {
  it('gives a piece its first sides and the coordinated tape of its type', () => {
    const next = withCantoNotation(banding({ bandType: 'Hard' }), '2L1C', COORD)
    expect(next.sides).toEqual({ top: true, bottom: false, left: true, right: true })
    expect(next.productId).toBe('2')
  })

  it('never replaces a tape the piece already has', () => {
    expect(withCantoNotation(banding({ productId: '3' }), '4L', COORD).productId).toBe('3')
  })

  it('clears the sides and leaves the tape alone on «—»', () => {
    const next = withCantoNotation(
      banding({ productId: '1', sides: sidesFromNotation('2L') }),
      '—',
      COORD,
    )
    expect(Object.values(next.sides).some(Boolean)).toBe(false)
    expect(next.productId).toBe('1')
  })
})

describe('withBandTypeToggle', () => {
  it('switches the type and brings the coordinated tape for it', () => {
    expect(withBandTypeToggle(banding({ productId: '1' }), 'Hard', 'Soft', COORD)).toMatchObject({
      bandType: 'Hard',
      productId: '2',
    })
  })

  it('pressing the type on screen returns to unstated', () => {
    const next = withBandTypeToggle(
      banding({ productId: '1', bandType: 'Soft' }),
      'Soft',
      'Soft',
      COORD,
    )
    expect(next.bandType).toBe('')
  })

  it('keeps the current tape when the board coordinates none', () => {
    expect(withBandTypeToggle(banding({ productId: '3' }), 'Hard', '', []).productId).toBe('3')
  })
})

describe('withBandingProduct', () => {
  it('reads the type off the tape chosen', () => {
    expect(withBandingProduct(banding({ bandType: 'Soft' }), '4', BY_ID)).toMatchObject({
      productId: '4',
      bandType: 'Hard',
    })
  })

  it('keeps the type when the tape is cleared', () => {
    expect(
      withBandingProduct(banding({ productId: '1', bandType: 'Soft' }), '', BY_ID),
    ).toMatchObject({
      productId: '',
      bandType: 'Soft',
    })
  })
})

describe('pieceReadout', () => {
  const req = (over: Partial<RequirementForm> = {}): RequirementForm => ({
    ...emptyRequirement('m1'),
    ...over,
  })

  it('reads a banded piece in the shop notation, with the type off its tape', () => {
    const r = req({
      height: 720,
      width: 560,
      quantity: 2,
      label: ' Lateral ',
      edgeBanding: banding({ productId: '2', sides: sidesFromNotation('1L1C') }),
    })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM))).toMatchObject({
      label: 'Lateral',
      dims: '720 × 560',
      quantity: 2,
      canto: '1L1C CD',
    })
  })

  it('says what is missing instead of inventing it', () => {
    const r = req({ height: 720, width: '', quantity: '' })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM))).toMatchObject({
      dims: '720 × ?',
      quantity: null,
      canto: null,
    })
    expect(pieceReadout(req(), BY_ID, pieceCutSize(req(), BY_ID, MM)).dims).toBe('')
  })

  it('leaves the type out when neither the piece nor its tape states one', () => {
    const r = req({ edgeBanding: banding({ sides: sidesFromNotation('2L') }) })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM)).canto).toBe('2L')
  })

  it('counts special edges per tape and prints the codes with their service', () => {
    const r = req({
      specialEdges: [
        { side: 'left', productId: '3' },
        { side: 'right', productId: '3' },
        { side: 'top', productId: '4' },
      ],
      hingingCode: 'B2',
      groovingCode: ' R1 ',
    })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM))).toMatchObject({
      specialTapes: 2,
      codes: 'Abis B2 · Ran R1',
    })
  })
})

describe('pieceCutSize', () => {
  const req = (over: Partial<RequirementForm> = {}): RequirementForm => ({
    ...emptyRequirement('m1'),
    height: 600,
    width: 400,
    ...over,
  })

  it('takes 1 mm off per side whose tape is hard, across that side', () => {
    // Tape 2 is hard: 2L takes the two millimetres off the width.
    const r = req({ edgeBanding: banding({ productId: '2', sides: sidesFromNotation('2L') }) })
    expect(pieceCutSize(r, BY_ID, MM)).toEqual({
      height: 600,
      width: 398,
      heightOff: 0,
      widthOff: 2,
    })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM)).cutDims).toBe('600 × 398')
  })

  it('reads a canto especial off its own tape', () => {
    // A soft Canto on the long sides and a hard special edge (tape 4) on one short side.
    const r = req({
      edgeBanding: banding({ productId: '1', sides: sidesFromNotation('2L') }),
      specialEdges: [{ side: 'top', productId: '4' }],
    })
    expect(pieceCutSize(r, BY_ID, MM)).toMatchObject({ height: 599, width: 400 })
  })

  it('follows the tape, not the Tipo toggle', () => {
    // CD on screen but a soft tape assigned: the API takes nothing off, and neither does this.
    const r = req({
      edgeBanding: banding({ productId: '1', bandType: 'Hard', sides: sidesFromNotation('2L') }),
    })
    expect(pieceCutSize(r, BY_ID, MM)).toMatchObject({ heightOff: 0, widthOff: 0 })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM)).cutDims).toBeNull()
  })

  it('waits for both measures', () => {
    expect(pieceCutSize(req({ width: '' }), BY_ID, MM)).toBeNull()
  })

  it('cuts at the final size once «✂ CD» is unticked, and the ✂ goes', () => {
    const r = req({
      edgeBanding: banding({ productId: '2', sides: sidesFromNotation('2L') }),
      hardEdgeCut: false,
    })
    expect(pieceCutSize(r, BY_ID, MM)).toEqual({
      height: 600,
      width: 400,
      heightOff: 0,
      widthOff: 0,
    })
    expect(pieceReadout(r, BY_ID, pieceCutSize(r, BY_ID, MM)).cutDims).toBeNull()
    // The tape is still hard: the tick still applies, it is just off.
    expect(hasHardCut(r, BY_ID, MM)).toBe(true)
  })

  it('reads a row saved before the column existed as cut under the rule', () => {
    const legacy: Partial<RequirementForm> = req({
      edgeBanding: banding({ productId: '2', sides: sidesFromNotation('2L') }),
    })
    delete legacy.hardEdgeCut
    expect(pieceCutSize(legacy as RequirementForm, BY_ID, MM)).toMatchObject({ width: 398 })
  })

  it('greys the tick out where no hard tape would cut anything', () => {
    const soft = req({ edgeBanding: banding({ productId: '1', sides: sidesFromNotation('2L') }) })
    expect(hasHardCut(soft, BY_ID, MM)).toBe(false)
    expect(hasHardCut(req(), BY_ID, MM)).toBe(false)
  })
})

describe('withCanto', () => {
  const withSpecial = (canto: string, side: 'left' | 'right'): RequirementForm => ({
    ...emptyRequirement('m1'),
    edgeBanding: banding({ sides: sidesFromNotation(canto) }),
    specialEdges: [{ side, productId: '3' }],
  })

  it('moves a special edge off the side the new Canto takes', () => {
    const next = withCanto(withSpecial('—', 'left'), '1L', COORD)
    expect(next?.edgeBanding.sides.left).toBe(true)
    expect(next?.specialEdges).toEqual([{ side: 'right', productId: '3' }])
  })

  it('refuses a Canto that would share a side with a special edge', () => {
    expect(withCanto(withSpecial('1L', 'right'), '2L', COORD)).toBeNull()
  })
})

describe('cantoOptions', () => {
  it('lists every Canto and turns off, with the reason, the ones a special edge blocks', () => {
    const r: RequirementForm = {
      ...emptyRequirement('m1'),
      specialEdges: [{ side: 'left', productId: '3' }],
    }
    const off = cantoOptions(r).filter((o) => o.disabled)
    expect(off.map((o) => o.value)).toEqual(['2L', '2L1C', '4L'])
    expect(off[0]?.label).toBe('2L — ocupado por canto especial')
    expect(cantoOptions(r, 'Sin canto')[0]).toEqual({
      value: '—',
      label: 'Sin canto',
      disabled: false,
    })
  })
})

// The assistant: one value per side, so the Canto and a canto especial can never share one.
describe('withSideChoice', () => {
  const row = (over: Partial<RequirementForm> = {}): RequirementForm => ({
    ...emptyRequirement('m1'),
    height: 600,
    width: 400,
    ...over,
  })

  it('gives a side a tape of its own, taking it from the Canto', () => {
    const r = row({ edgeBanding: banding({ productId: '1', sides: sidesFromNotation('2L') }) })
    const next = withSideChoice(r, 'right', '3', COORD)
    expect(next.edgeBanding.sides).toEqual({ left: true, right: false, top: false, bottom: false })
    expect(next.specialEdges).toEqual([{ side: 'right', productId: '3' }])
    expect([sideChoice(next, 'left'), sideChoice(next, 'right')]).toEqual(['canto', '3'])
  })

  it('gives it back to the Canto, or leaves it bare, dropping its own tape', () => {
    const r = row({ specialEdges: [{ side: 'top', productId: '3' }] })
    const canto = withSideChoice(r, 'top', 'canto', COORD)
    expect([canto.edgeBanding.sides.top, canto.specialEdges]).toEqual([true, []])
    expect(sideChoice(withSideChoice(canto, 'top', '', COORD), 'top')).toBe('')
  })

  it('brings the coordinated tape with the first side of the Canto, and keeps a chosen one', () => {
    expect(withSideChoice(row(), 'left', 'canto', COORD).edgeBanding.productId).toBe('1')
    const chosen = row({ edgeBanding: banding({ productId: '3' }) })
    expect(withSideChoice(chosen, 'left', 'canto', COORD).edgeBanding.productId).toBe('3')
  })
})

describe('sideOptions', () => {
  const r = {
    ...emptyRequirement('m1'),
    edgeBanding: banding({ productId: '1', sides: sidesFromNotation('1L') }),
  }

  it('offers bare, the Canto by its tape, and the other tapes, the ones in use first', () => {
    const options = sideOptions(r, 'right', CATALOG, 18, BY_ID, ['4'])
    expect(options.map((o) => o.value)).toEqual(['', 'canto', '4', '2', '3'])
    expect(options[1]?.sublabel).toBe('BLN CS · TC-1')
    expect(options[2]?.sublabel).toBe('CHM CD · TC-4 · en uso')
  })

  it('leaves out a width that does not cover the board', () => {
    expect(sideOptions(r, 'right', CATALOG, 36, BY_ID).map((o) => o.value)).toEqual(['', 'canto'])
  })

  it('still names what a side carries when the catalogue no longer has it', () => {
    const gone = { ...r, specialEdges: [{ side: 'right' as const, productId: '99' }] }
    const last = sideOptions(gone, 'right', CATALOG, 18, BY_ID).at(-1)
    expect(last).toEqual({ value: '99', label: 'Tapacanto fuera del catálogo activo' })
  })

  it('names a tape by its alias, or by its code when it has none', () => {
    expect(tapeShortName(tape('5', ' chm ', 'Soft'))).toBe('CHM')
    expect(tapeShortName({ ...tape('5', '', 'Soft'), alias: null })).toBe('TC-5')
  })
})
