// How the shop's codes are written, so the workshop reads one spelling: `2p l`, `P2 (L)` and `2P(L)`
// were the same work. A code takes its form when it enters the despiece (typed, pasted or picked),
// and what it leaves unsaid is asked instead of guessed (`doubtOf`). A text that is none of the
// shop's codes (`FILO 45°`) stays as typed: it is still work.

import { kindOf } from './readWork'

export type WorkSide = 'L' | 'C'

// `2P (L) A 10CM`: how many each piece takes, along which side (L = its longer measure), and whatever
// else the shop should know.
export interface Perforations {
  units: number
  side: WorkSide | null
  note: string
}

// The code of the perforations, whichever service bills them.
export const PERFORATION_CODE = 'P'
// The most the shop had put on a piece by December 2026. More is asked about, never refused.
export const USUAL_PERFORATIONS = 4

const clean = (text: string): string => text.trim().replace(/\s+/g, ' ')

// The side in brackets (closed, or cut short by the end) or alone, never the start of a word.
const SIDE = '(?: ?(?:\\( ?([LC]) ?(?:\\)|$)|([LC])(?![A-ZÑ0-9])))?'
// `2P`, `2 P`, `2PL`; not `2PIEZAS`. Or `P2`; not a measure, `P2/50`.
const COUNT_FIRST = new RegExp(`^(\\d+) ?P(?![ABD-KM-ZÑ0-9]|[LC][A-ZÑ0-9])${SIDE}`, 'i')
const CODE_FIRST = new RegExp(`^P ?(\\d+)(?![\\d/.,])${SIDE}`, 'i')
// A side that is none: `(K)`, `(LC)`, a letter alone. Dropped, since the side is asked again. Not the
// `A` of `2P A 10CM`.
const WRONG_SIDE = /^(?:\([^)]*\)?|[B-ZÑ](?![A-ZÑ0-9]))/i

interface Start {
  units: number
  side: WorkSide | null
  rest: string
}

const startOf = (text: string): Start | null => {
  const found = COUNT_FIRST.exec(text) ?? CODE_FIRST.exec(text)
  const units = Number(found?.[1] ?? 0)
  if (!found || units === 0) return null
  const side = ((found[2] ?? found[3])?.toUpperCase() as WorkSide | undefined) ?? null
  const rest = text.slice(found[0].length).trim()
  return { units, side, rest: side ? rest : rest.replace(WRONG_SIDE, '').trim() }
}

/** The perforations a text says, or null when it is some other work. */
export const readPerforations = (raw: string): Perforations | null => {
  const start = startOf(clean(raw))
  return start && { units: start.units, side: start.side, note: start.rest.toUpperCase() }
}

/** `2P (L)`: the one way the workshop reads them. */
export const perforationCode = ({ units, side, note = '' }: Partial<Perforations>): string =>
  [`${units}P`, side && `(${side})`, note].filter(Boolean).join(' ')

/** A code in the shop's form; any other text as typed, without the stray spaces. */
export const standardWork = (raw: string): string => {
  const text = clean(raw)
  const perforations = readPerforations(text)
  if (perforations) return perforationCode(perforations)
  // Only the code of a groove or a division has a form: the measure after it is the shop's own.
  const kind = kindOf(text)
  return kind === 'groovingCode' || kind === 'divisionCode'
    ? text.toUpperCase().replace(/^(RAN|DIV)(?=\d)/, '$1 ')
    : text
}

const JOINT = /^(?:[\s,;+·&/-]|Y )+/i
const ANOTHER = /^(?:RAN|DIV|ENS|E ?\d)/i
// Perforations written after another work, side and all: `RAN 3MM 2P (L)`. A bare `P8` there is a
// depth.
const LATER = /[\s,;+·&]+(?:Y )?(?=(?:\d+ ?P|P ?\d+) ?(?:\( ?[LC] ?\)|[LC](?![A-ZÑ0-9])))/i

const cutAt = (text: string): [string, string] | null => {
  const start = startOf(text)
  if (start) {
    const next = start.rest.replace(JOINT, '')
    const follows = startOf(next)
    if (follows && (follows.side || COUNT_FIRST.test(next))) return [perforationCode(start), next]
    if (ANOTHER.test(next)) return [perforationCode(start), next]
  }
  const later = LATER.exec(text)
  return later && later.index > 0
    ? [text.slice(0, later.index), text.slice(later.index + later[0].length)]
    : null
}

/** The works of one text, each in the shop's form: `2P (L) 2P (C)` is two, and read as one it billed
 * only the first. */
export const splitWorks = (raw: string): string[] => {
  const text = clean(raw)
  if (!text) return []
  const cut = cutAt(text)
  return cut ? [standardWork(cut[0]), ...splitWorks(cut[1])] : [standardWork(text)]
}

export interface WorkDoubt {
  ask: string
  options: string[]
  // What filing it as it stands is called; null when the shop could not do the work without the answer.
  keep: string | null
}

const SIDES: WorkSide[] = ['L', 'C']
const letters = (text: string): string => text.toUpperCase().replace(/[^A-ZÑ0-9]/g, '')

// One slip apart: a key missed, added, wrong, or two swapped.
const oneSlip = (a: string, b: string): boolean => {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i += 1
  const [restA, restB] = [a.slice(i), b.slice(i)]
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  )
}

// What a text nothing reads was probably meant to be: `2O (L)`, `2PP (L)`, `L2P`, `RNA 3MM`.
const meantBy = (text: string): string[] => {
  const typed = letters(text)
  const units = Number(/^\D*(\d)\D*$/.exec(typed)?.[1] ?? 0)
  if (units > 0) {
    const sorted = (s: string) => [...s].sort().join('')
    // A side already said is not the slip: `3´P (C)` is not `3P (L)`.
    const said = SIDES.filter((side) => typed.endsWith(side))
    const sides = (said.length ? said : SIDES).filter((side) => {
      const code = `${units}P${side}`
      return oneSlip(typed, code) || sorted(typed) === sorted(code)
    })
    // `2L` misses the P; `2O` is one slip from `2P`, which says no side: both are offered.
    if (sides.length) return sides.map((side) => perforationCode({ units, side }))
    if (typed.length === 2 && typed.startsWith(String(units)) && oneSlip(typed, `${units}P`)) {
      return SIDES.map((side) => perforationCode({ units, side }))
    }
  }
  const word = /^[A-ZÑ]+/i.exec(text)?.[0] ?? ''
  return ['RAN', 'DIV']
    .filter((code) => word.length > 1 && oneSlip(word.toUpperCase(), code))
    .map((code) => standardWork(code + text.slice(word.length)))
}

/** What to ask about a code before the shop gets it, or null when it says everything. Of several in one
 * text, the first that leaves something out. */
export const doubtOf = (raw: string): WorkDoubt | null => {
  const works = splitWorks(raw)
  if (works.length > 1) {
    for (const [i, work] of works.entries()) {
      const doubt = doubtOf(work)
      const whole = (option: string) => works.map((w, k) => (k === i ? option : w)).join(' ')
      if (doubt) return { ...doubt, options: doubt.options.map(whole) }
    }
    return null
  }
  const text = works[0] ?? ''
  const keep = `Dejar «${text}»`
  const read = readPerforations(text)
  if (read) {
    if (!read.side) {
      const options = SIDES.map((side) => perforationCode({ ...read, side }))
      return { ask: '¿En qué lado van?', options, keep: null }
    }
    if (read.units <= USUAL_PERFORATIONS) return null
    const first = Number(String(read.units)[0])
    const meant = read.units > 9 && first <= USUAL_PERFORATIONS
    return {
      ask: `¿${read.units} en cada pieza?`,
      options: meant ? [perforationCode({ ...read, units: first })] : [],
      keep: `Sí, ${read.units} en cada una`,
    }
  }
  // The count alone, or the code alone.
  if (/^[1-9]$/.test(text)) {
    const options = SIDES.map((side) => perforationCode({ units: Number(text), side }))
    return { ask: '¿Perforaciones? ¿En qué lado?', options, keep }
  }
  const alone = /^P ?\(? ?([LC])? ?\)?$/i.exec(text)
  if (alone) {
    const side = (alone[1]?.toUpperCase() ?? 'L') as WorkSide
    const options = [2, 3, 4].map((units) => perforationCode({ units, side }))
    return { ask: '¿Cuántas en cada pieza?', options, keep }
  }
  if (kindOf(text)) return null
  const options = meantBy(text)
  return options.length ? { ask: '¿Quisiste decir…?', options, keep } : null
}

/** «en el largo · 720 mm», so nobody has to remember that L is the longer measure. */
export const sideHint = (
  side: WorkSide,
  piece: { height: number | string; width: number | string },
): string => {
  const [h, w] = [Number(piece.height), Number(piece.width)]
  const mm = side === 'L' ? Math.max(h, w) : Math.min(h, w)
  return `en el ${side === 'L' ? 'largo' : 'corto'}${h > 0 && w > 0 ? ` · ${mm} mm` : ''}`
}

const MAX_MATCHES = 5

/** The codes that start the way the text does, for the list under the box. */
export const matchingWorks = (raw: string, known: string[]): string[] => {
  const typed = letters(raw)
  if (!typed) return []
  return [...new Set(known)]
    .filter((code) => letters(code).startsWith(typed) && letters(code) !== typed)
    .slice(0, MAX_MATCHES)
}
