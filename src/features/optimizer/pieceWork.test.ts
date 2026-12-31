import { describe, expect, it } from 'vitest'
import type { AdditionalService } from 'src/features/services/types'
import { buildPayload, emptyMaterial, emptyRequirement } from './optimizerForm'
import type { RequirementForm } from './optimizerForm'
import type { RequirementInput } from './types'
import {
  MAX_WORKS,
  addWork,
  assembliesInUse,
  billWorkAs,
  knownWorks,
  piecesMissingWorkSide,
  recountWork,
  removeWork,
  replaceWork,
  withWorkOf,
  worksInUse,
} from './pieceWork'
import { rowWorks } from './readWork'

const row = (overrides: Partial<RequirementForm> = {}): RequirementForm => ({
  ...emptyRequirement('m1'),
  ...overrides,
})
const typed = (text: string, serviceId = '', units = 1) => ({ text, serviceId, units })
const added = (r: RequirementForm, text: string): RequirementForm => {
  const next = addWork(r, text)
  if (typeof next === 'string') throw new Error(next)
  return next
}

const HINGE: AdditionalService = {
  id: '1',
  name: 'Abisagrado',
  price: 0.25,
  isActive: true,
  createsWork: true,
  code: 'P',
  chargeBy: 'count',
  assemblyLayers: null,
}

describe('addWork', () => {
  it('writes each work of the text in the shop’s form', () => {
    expect(added(row(), 'p2 l, 3p(c)').work).toEqual([typed('2P (L)'), typed('3P (C)')])
    const both = added(row(), 'E1 2p l')
    expect([both.assemblyCode, both.assemblyAllowance, both.work]).toEqual([
      'E1',
      true,
      [typed('2P (L)')],
    ])
  })

  it('takes all the works of a text or none', () => {
    expect(addWork(row({ work: [typed('3P (C)')] }), '2P (L) 3pc')).toMatch(/ya lleva «3P \(C\)»/)
  })

  it('corrects the spelling an older quote had, once the cell is touched', () => {
    const old = row({ hingingCode: '2p(l)', work: [typed('RAN3MM', '6')] })
    expect(added(old, 'FILO 45°')).toMatchObject({
      hingingCode: '2P (L)',
      work: [typed('RAN 3MM', '6'), typed('FILO 45°')],
    })
    expect(addWork(old, '  ')).toBe(old)
  })

  it('writes down the service of a count the seller stands by, and only of that one', () => {
    const next = addWork(row(), '22p l 2p c', { services: [HINGE] }) as RequirementForm
    expect(next.work).toEqual([typed('22P (L)', '1', 22), typed('2P (C)')])
  })

  it('keeps a text of its own beside the other works', () => {
    const next = added(added(row({ divisionCode: 'DIV 2/50' }), ' 2P (L) '), 'FILO 45°')
    expect(next.work).toEqual([typed('2P (L)'), typed('FILO 45°')])
    expect([next.divisionCode, next.assemblyAllowance]).toEqual(['DIV 2/50', false])
  })

  it('marks the row as a layer when the work is an ensamble', () => {
    const layer = added(row(), 'E1')
    expect([layer.assemblyCode, layer.assemblyAllowance, layer.work]).toEqual(['E1', true, []])
  })

  it('says why it cannot take one', () => {
    expect(addWork(row({ hingingCode: '2P (L)' }), '2p (l)')).toMatch(/ya lleva/)
    expect(addWork(row({ assemblyCode: 'E1' }), 'E2')).toMatch(/«E1»/)
    const full = row({ work: Array.from({ length: MAX_WORKS }, (_, i) => typed(`${i + 1}P`)) })
    expect(addWork(full, '9P')).toMatch(/6 trabajos/)
  })
})

describe('removeWork and billWorkAs', () => {
  const old = row({ hingingCode: '2P (L)', work: [typed('RAN 3MM'), typed('FILO 45°')] })

  it('removes from the list or from an older quote’s field', () => {
    expect(removeWork(old, 0).work).toEqual([typed('FILO 45°')])
    expect(removeWork(old, 'hingingCode')).toMatchObject({ hingingCode: '', work: old.work })
  })

  it('bills a work as the service picked by hand, moving an old field to the list', () => {
    expect(billWorkAs(old, 1, '1', 3).work[1]).toEqual(typed('FILO 45°', '1', 3))
    const moved = billWorkAs(old, 'hingingCode', '1', 2)
    expect([moved.hingingCode, moved.work[2]]).toEqual(['', typed('2P (L)', '1', 2)])
  })
})

describe('recountWork', () => {
  const services: AdditionalService[] = [
    HINGE,
    { ...HINGE, id: '6', name: 'Ranurado', code: 'RAN', chargeBy: 'piece' },
  ]
  const recount = (r: RequirementForm, i: number, units: number) => {
    const work = rowWorks(r, services)[i]
    if (!work) throw new Error('no such work')
    return recountWork(r, work, units)
  }
  const seen = (r: RequirementForm | string) =>
    typeof r === 'string' ? r : rowWorks(r, services).map((w) => [w.text, w.units])

  it('writes the count in the code, so the shop reads what is billed', () => {
    const typedNow = row({ work: [typed('2P (L) A 10CM'), typed('RAN 3MM')] })
    expect(seen(recount(typedNow, 0, 3))).toEqual([
      ['3P (L) A 10CM', 3],
      ['RAN 3MM', 1],
    ])
    const saved = row({ work: [typed('RAN 3MM', '6'), typed('2P (L)', '1', 2)] })
    expect(seen(recount(saved, 1, 4))).toEqual([
      ['RAN 3MM', 1],
      ['4P (L)', 4],
    ])
    expect(seen(recount(row({ hingingCode: 'P2 (C)' }), 0, 3))).toEqual([['3P (C)', 3]])
  })

  it('keeps the count on the bill alone for a text that says none', () => {
    expect(seen(recount(row({ work: [typed('558', '1')] }), 0, 3))).toEqual([['558', 3]])
  })

  it('refuses the count another work of the piece already has', () => {
    const two = row({ work: [typed('2P (L)'), typed('3P (L)')] })
    expect(recount(two, 0, 3)).toMatch(/ya lleva «3P \(L\)»/)
  })
})

describe('replaceWork', () => {
  const three = row({
    hingingCode: '2P',
    assemblyCode: 'E1',
    assemblyAllowance: true,
    work: [typed('3P'), typed('FILO 45°')],
  })

  it('corrects a tag in its place, and moves an old field to the list', () => {
    expect(replaceWork(three, 0, '3p l')).toMatchObject({
      work: [typed('3P (L)'), typed('FILO 45°')],
    })
    expect(replaceWork(three, 'hingingCode', '2pc')).toMatchObject({
      hingingCode: '',
      work: [typed('3P'), typed('FILO 45°'), typed('2P (C)')],
    })
  })

  it('renames an assembly, and a blank removes whatever it was', () => {
    expect(replaceWork(three, 'assemblyCode', 'E2')).toMatchObject({
      assemblyCode: 'E2',
      assemblyAllowance: true,
    })
    expect(replaceWork(three, 'assemblyCode', '')).toMatchObject({
      assemblyCode: '',
      assemblyAllowance: false,
    })
    expect(replaceWork(three, 1, '')).toMatchObject({ work: [typed('3P')] })
  })

  it('says why it cannot, like a new one', () => {
    expect(replaceWork(three, 1, 'p3')).toMatch(/ya lleva/)
  })
})

describe('piecesMissingWorkSide', () => {
  it('names the pieces the shop would have to ask about', () => {
    const rows = [
      row({ work: [typed('2P (L)')] }),
      row({ work: [typed('FILO 45°'), typed('2P')] }),
      row({ hingingCode: '3P' }),
      // More than usual, a slip, and one saved with its service: none of them stops the quote.
      row({ work: [typed('22P (L)'), typed('2O (L)'), typed('2P', '1', 2)] }),
      row(),
    ]
    expect(piecesMissingWorkSide(rows)).toEqual([1, 2])
  })
})

describe('withWorkOf', () => {
  it('copies the whole cell, blanks included, sharing nothing', () => {
    const src = row({ work: [typed('2P (L)')] })
    const next = withWorkOf(row({ groovingCode: 'RAN 3MM', assemblyCode: 'E1' }), src)
    expect(next).toMatchObject({ work: src.work, groovingCode: '', assemblyCode: '' })
    expect(next.work[0]).not.toBe(src.work[0])
    expect(next.assemblyAllowance).toBe(false)
  })

  it('does not mark a row from before the assembly rule that already has that code', () => {
    const old = { assemblyCode: 'E1', assemblyAllowance: false }
    expect(withWorkOf(row(old), row(old)).assemblyAllowance).toBe(false)
    expect(withWorkOf(row(), row(old)).assemblyAllowance).toBe(true)
  })
})

describe('what the despiece already uses', () => {
  it('lists each code once, in order, by what it bills', () => {
    const rows = [
      row({ hingingCode: '2P (L)', assemblyCode: 'E1' }),
      row({ work: [typed('3P (L)'), typed('FILO 45°')] }),
      row({ work: [typed('2P (L)')], assemblyCode: ' E1 ' }),
    ]
    expect(assembliesInUse(rows)).toEqual(['E1'])
    expect([...worksInUse(rows, [HINGE])]).toEqual([
      ['1', ['2P (L)', '3P (L)']],
      ['', ['FILO 45°']],
    ])
  })
})

describe('knownWorks', () => {
  it('offers what the despiece has, the catalog’s codes and the next Ens', () => {
    const rows = [row({ work: [typed('2P (L)'), typed('RAN 3MM')], assemblyCode: 'E1' })]
    const groove = { ...HINGE, id: '6', code: 'RAN', chargeBy: 'piece' as const }
    expect(new Set(knownWorks(rows, [HINGE, groove]))).toEqual(
      new Set(['2P (L)', 'RAN 3MM', 'RAN', 'E1', 'E2']),
    )
    expect(knownWorks([], [])).toEqual(['RAN', 'DIV', 'E1'])
  })
})

describe('buildPayload', () => {
  const material = { ...emptyMaterial(), uid: 'm1', boardId: '7' }
  const piece = (overrides: Partial<RequirementForm>) =>
    row({ height: 600, width: 400, quantity: 1, ...overrides })
  const sent = (r: RequirementForm, services?: AdditionalService[]) =>
    buildPayload([material], [r], services).requirements[0] as RequirementInput

  it('sends nothing about work for a piece without any', () => {
    expect(sent(piece({}), [HINGE])).not.toHaveProperty('work')
  })

  it('sends what the catalog read, and the text alone when nothing reads it', () => {
    const r = piece({ work: [typed('2P (L)'), typed('FILO 45°')] })
    expect(sent(r, [HINGE]).work).toEqual([
      { text: '2P (L)', serviceId: 1, units: 2 },
      { text: 'FILO 45°' },
    ])
  })

  it('moves an older quote’s code to the list only when a service bills it', () => {
    const r = piece({ hingingCode: '2P (L)', divisionCode: 'DIV 2/50', assemblyCode: 'E1' })
    expect(sent(r, [HINGE])).toMatchObject({
      work: [{ text: '2P (L)', serviceId: 1, units: 2 }],
      divisionCode: 'DIV 2/50',
      assemblyCode: 'E1',
    })
    expect(sent(r, [HINGE])).not.toHaveProperty('hingingCode')
    // With no catalog it travels as it was saved.
    expect(sent(r)).toMatchObject({ hingingCode: '2P (L)', divisionCode: 'DIV 2/50' })
    expect(sent(r)).not.toHaveProperty('work')
  })

  it('keeps a saved work’s service before the catalog loads', () => {
    expect(sent(piece({ work: [typed('X', '1', 3)] })).work).toEqual([
      { text: 'X', serviceId: 1, units: 3 },
    ])
  })
})
