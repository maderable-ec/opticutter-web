import { describe, expect, it } from 'vitest'
import { doubtOf, matchingWorks, splitWorks, standardWork } from './workNotation'

describe('standardWork', () => {
  // Every spelling of a perforation the shop had written by December 2026, and the ones it could.
  it.each([
    ['2P (L)', ['2P (L)', '2P(L)', '2p (l)', '2P L', '2p l', 'P2 (L)', 'p2 l', '2pl', '2 p ( l )']],
    ['2P (C)', ['2P(C)', '2p (C)', '2PC', 'P2(c)', '2P (C']],
    ['3P (L)', ['3P(L)', '3p (l)', 'P3 (L)']],
    ['4P (L)', ['4P(L)', 'P4 (L)']],
    ['2P (L) A 10CM', ['2P (L) A 10CM', 'p2 (l)  a 10cm']],
    ['2P', ['2p', 'P2', '2P (K)', '2P (LC)', '2P K']],
    ['2P A 10CM', ['2P A 10CM']],
  ])('writes «%s» one way', (code, spellings) => {
    expect(spellings.map(standardWork)).toEqual(spellings.map(() => code))
  })

  it('gives the code of a groove or a division its form, and leaves the measure', () => {
    const typed = ['ran 3mm', 'RAN3MM', 'Ran R4/15MM P8', 'DIV2-35MM', 'div 2/50', '2/50mm']
    expect(typed.map(standardWork)).toEqual([
      ...['RAN 3MM', 'RAN 3MM', 'RAN R4/15MM P8', 'DIV 2-35MM', 'DIV 2/50', '2/50MM'],
    ])
  })

  it('leaves alone what is not one of the shop’s codes', () => {
    const texts = ['FILO 45°', 'Bisagra oculta', '558', 'MF:240X210', 'Ens 30mm', '2PP (L)', '0P']
    expect(texts.map(standardWork)).toEqual(texts)
  })

  it('changes nothing the second time', () => {
    const texts = ['p2 l', '2P (K)', 'DIV2-35MM', '2P (L) A 10CM', 'FILO 45°']
    for (const once of texts.map(standardWork)) expect(standardWork(once)).toBe(once)
  })
})

describe('splitWorks', () => {
  it.each([
    ['2P (L) 2P (C)', ['2P (L)', '2P (C)']],
    ['2p l + 2p c', ['2P (L)', '2P (C)']],
    ['2P (L), 3P (C) y RAN 3MM', ['2P (L)', '3P (C)', 'RAN 3MM']],
    ['P2 (L) P2 (C)', ['2P (L)', '2P (C)']],
    ['RAN 3MM 2P (L)', ['RAN 3MM', '2P (L)']],
    ['RAN R4/15MM P8 p2 l', ['RAN R4/15MM P8', '2P (L)']],
    ['ENSAM 30MM 2P (L)', ['ENSAM 30MM', '2P (L)']],
    ['2P (L) E1', ['2P (L)', 'E1']],
    ['2P (L) A 10CM 2P (C)', ['2P (L) A 10CM', '2P (C)']],
  ])('separates «%s»', (text, works) => expect(splitWorks(text)).toEqual(works))

  // Real texts with a space, a comma, a sign or a `Y` inside that are one work.
  it.each([
    '2P (L) A 10CM',
    'RAN R4/15MM P8',
    'R4/15MM P8',
    '2PIEZAS RAN 3MM A 1,5',
    'DIV EN 5.5CM Y 3.5CM 1L CS',
    'DIV EN 3,5CM(1L CS) Y 5,5CM',
    'DIV 1/50 1/35',
    '1-53 1-55',
    'ENSAMB 30MM TIRAS',
    'FILO 45°',
    '1L CD 1 CS',
  ])('keeps «%s» whole', (text) => expect(splitWorks(text)).toEqual([text]))

  it('is nothing for a blank', () => expect(splitWorks('  ')).toEqual([]))
})

describe('doubtOf', () => {
  it('asks the side the shop cannot guess, and does not let it go unsaid', () => {
    for (const text of ['2p', '2P (K)', '2P (LC)']) {
      expect(doubtOf(text)).toMatchObject({ options: ['2P (L)', '2P (C)'], keep: null })
    }
    expect(doubtOf('2P A 10CM')?.options).toEqual(['2P (L) A 10CM', '2P (C) A 10CM'])
  })

  it('asks about more than the shop ever put on a piece', () => {
    expect(doubtOf('22P (L)')).toMatchObject({ options: ['2P (L)'], keep: 'Sí, 22 en cada una' })
    expect(doubtOf('6P (C)')).toMatchObject({ options: [], keep: 'Sí, 6 en cada una' })
    expect(doubtOf('4P (L)')).toBeNull()
  })

  it('asks about the first of several that leaves something out', () => {
    expect(doubtOf('RAN 3MM 2P (L) 3P')).toMatchObject({
      options: ['RAN 3MM 2P (L) 3P (L)', 'RAN 3MM 2P (L) 3P (C)'],
      keep: null,
    })
    expect(doubtOf('2P (L) 2P (C)')).toBeNull()
  })

  it.each([
    ['2', ['2P (L)', '2P (C)']],
    ['P (C)', ['2P (C)', '3P (C)', '4P (C)']],
    ['2O (L)', ['2P (L)']],
    ['2PP (L)', ['2P (L)']],
    ['3´P (C)', ['3P (C)']],
    ['2L', ['2P (L)']],
    ['L2P', ['2P (L)']],
    ['2O', ['2P (L)', '2P (C)']],
    ['RNA 3MM', ['RAN 3MM']],
    ['DVI 2/50', ['DIV 2/50']],
    ['DIB 2/50', ['DIV 2/50']],
  ])('offers what «%s» was probably meant to be', (text, options) => {
    expect(doubtOf(text)?.options).toEqual(options)
  })

  it.each([
    ...['2P (L)', 'p2 l', '2P (L) A 10CM', 'RAN 3MM', 'DIV 2/50', 'E1', '36MM', 'R6MM/20MM'],
    ...['FILO 45°', '558', 'B2', 'MF:240X210', '1L CD 1 CS', 'BISAGRA OCULTA', 'Z', ''],
  ])('has nothing to ask about «%s»', (text) => expect(doubtOf(text)).toBeNull())
})

describe('matchingWorks', () => {
  const known = ['2P (L)', 'RAN', 'RAN 3MM', 'DIV', '2P (L) A 10CM', 'RAN 3MM']

  it('lists each code that starts like the text, however it is spelled', () => {
    expect(matchingWorks('r', known)).toEqual(['RAN', 'RAN 3MM'])
    expect(matchingWorks('2p(l', known)).toEqual(['2P (L) A 10CM'])
  })

  it('has nothing for an empty box, or a code already whole', () => {
    expect(matchingWorks(' ', known)).toEqual([])
    expect(matchingWorks('ran 3mm', known)).toEqual([])
  })
})
