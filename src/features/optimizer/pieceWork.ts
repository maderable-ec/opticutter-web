// Writing the «Taller» column: one box for all the shop's work on a piece, where there used to be four
// columns that were empty on 97 of every 100 rows. A code is a work of the row (`work`), written in the
// shop's one form (`workNotation.ts`) and billed by what it says (`readWork.ts`) — except an Ens code,
// which names the rows glued together and moves their cut (`assemblyRows.ts`).

import { nextAssemblyCode } from 'src/shared/utils/assembly'
import { WORKSHOP_CODE_MAX_LENGTH } from 'src/shared/utils/workshopCodes'
import type { AdditionalService } from 'src/features/services/types'
import { withAssemblyCode } from './assemblyRows'
import type { RequirementForm } from './optimizerForm'
import {
  OLD_WORK_FIELDS,
  isAssemblyCode,
  readWork,
  rowWorks,
  saidCount,
  type OldWorkField,
  type RowWork,
  writtenWorks,
} from './readWork'
import { PERFORATION_CODE, doubtOf, splitWorks, standardWork, type WorkDoubt } from './workNotation'

// Mirrors the API's `max_length` on `work`.
export const MAX_WORKS = 6

// Everything «Taller» may write on a row.
export const WORK_FIELDS = ['work', ...OLD_WORK_FIELDS, 'assemblyCode'] as const

const addOne = (r: RequirementForm, text: string): RequirementForm | string => {
  if (isAssemblyCode(text)) {
    const taken = r.assemblyCode?.trim()
    return taken && taken !== text
      ? `ya es una capa del ensamble «${taken}»: quítalo para poner «${text}»`
      : withAssemblyCode(r, text)
  }
  const works = rowWorks(r, [])
  if (works.some((w) => standardWork(w.text).toUpperCase() === text.toUpperCase())) {
    return `ya lleva «${text}»`
  }
  if (works.length >= MAX_WORKS) return `ya lleva ${MAX_WORKS} trabajos`
  return { ...r, work: [...(r.work ?? []), { text, serviceId: '', units: 1 }] }
}

// The works the row already had, in the shop's form: touching the cell is when an older quote's
// spelling is corrected, never reading it.
const respelled = (r: RequirementForm): RequirementForm => {
  const spell = (text: string) => standardWork(text).slice(0, WORKSHOP_CODE_MAX_LENGTH)
  const next = { ...r, work: (r.work ?? []).map((w) => ({ ...w, text: spell(w.text) })) }
  for (const field of OLD_WORK_FIELDS) if (r[field]?.trim()) next[field] = spell(r[field])
  return next
}

/** The row with what the box says — one work, or several (`2P (L) 2P (C)`) — or why it cannot take it.
 * `asIs`: the seller was asked about it and stands by it, so the service that reads it is written down
 * as the answer and nobody asks again. */
export const addWork = (
  r: RequirementForm,
  raw: string,
  asIs?: { services: AdditionalService[] },
): RequirementForm | string => {
  let next = r
  for (const text of splitWorks(raw)) {
    const added = addOne(next, text.slice(0, WORKSHOP_CODE_MAX_LENGTH))
    if (typeof added === 'string') return added
    const read = asIs && doubtOf(text)?.keep ? readWork(text, asIs.services) : null
    next = read
      ? billWorkAs(added, (added.work ?? []).length - 1, String(read.service.id), read.units)
      : added
  }
  return next === r ? r : respelled(next)
}

/** The row without one of its works (`rowWorks` keys). */
export const removeWork = (r: RequirementForm, key: OldWorkField | number): RequirementForm =>
  typeof key === 'number'
    ? { ...r, work: (r.work ?? []).filter((_, i) => i !== key) }
    : { ...r, [key]: '' }

/** Where a tag of the cell lives in its row: a work, or its Ens code. */
export type WorkKey = RowWork['key'] | 'assemblyCode'

/** The row with one of its tags written again, in the place it had. A blank text removes it. */
export const replaceWork = (
  r: RequirementForm,
  key: WorkKey,
  raw: string,
  asIs?: { services: AdditionalService[] },
): RequirementForm | string => {
  const without = key === 'assemblyCode' ? withAssemblyCode(r, '') : removeWork(r, key)
  const next = addWork(without, raw, asIs)
  if (typeof next === 'string' || typeof key !== 'number') return next
  const rest = without.work ?? []
  const added = (next.work ?? []).slice(rest.length)
  return { ...next, work: [...rest.slice(0, key), ...added, ...rest.slice(key)] }
}

/** What to ask about a work already on the row. Not one whose service was told by hand, or saved. */
export const workDoubt = (r: RequirementForm, { key, text }: RowWork): WorkDoubt | null =>
  typeof key === 'number' && r.work[key]?.serviceId ? null : doubtOf(text)

/** Flat indices of the pieces with perforations that do not say their side. The shop could not make
 * them, so like a canto without its tape it stops the quote, not the plan. */
export const piecesMissingWorkSide = (rows: RequirementForm[]): number[] =>
  rows.flatMap((r, i) => (rowWorks(r, []).some((w) => workDoubt(r, w)?.keep === null) ? [i] : []))

/** One work billed as the service the seller picked, whatever its text says; '' reads it again. */
export const billWorkAs = (
  r: RequirementForm,
  key: OldWorkField | number,
  serviceId: string,
  units: number,
): RequirementForm => {
  if (typeof key === 'number') {
    return {
      ...r,
      work: (r.work ?? []).map((w, i) => (i === key ? { ...w, serviceId, units } : w)),
    }
  }
  const entry = { text: r[key]?.trim() ?? '', serviceId, units }
  return { ...r, [key]: '', work: [...(r.work ?? []), entry] }
}

/** The row with another count per piece of one of its works, or why it cannot be. A text that says the
 * count is written again with the new one (`2P (L)` → `3P (L)`), which is what the row shows and the
 * shop makes; only for one that says none (`558`) is the count the bill's alone. */
export const recountWork = (
  r: RequirementForm,
  { key, text, serviceId, service }: RowWork,
  units: number,
): RequirementForm | string =>
  service && saidCount(text, service) !== null
    ? // Its first number is the count, in every form that says one.
      replaceWork(r, key, text.replace(/\d+/, String(units)))
    : billWorkAs(r, key, serviceId, units)

/** The row with another one's works, its own Ens code left alone. */
export const withWorksOf = (r: RequirementForm, src: RequirementForm): RequirementForm => ({
  ...r,
  work: (src.work ?? []).map((w) => ({ ...w })),
  hingingCode: src.hingingCode ?? '',
  groovingCode: src.groovingCode ?? '',
  divisionCode: src.divisionCode ?? '',
})

/** The row with the whole «Taller» cell of another one, for the fills and the pasted cell. */
export const withWorkOf = (r: RequirementForm, src: RequirementForm): RequirementForm => {
  const next = withWorksOf(r, src)
  // The same Ens code is not a new one: rewriting it would mark a row from before the assembly
  // rule, and move the cut of a quote nobody meant to touch.
  const code = src.assemblyCode ?? ''
  return code === (r.assemblyCode ?? '') ? next : withAssemblyCode(next, code)
}

/** The distinct Ens codes of the despiece, in order. */
export const assembliesInUse = (rows: RequirementForm[]): string[] => [
  ...new Set(rows.map((r) => r.assemblyCode?.trim() ?? '').filter(Boolean)),
]

/** The distinct texts already written in the despiece, by the service they bill ('' = none). */
export const worksInUse = (
  rows: RequirementForm[],
  services: AdditionalService[],
): Map<string, string[]> => {
  const byService = new Map<string, string[]>()
  for (const { text, serviceId } of rows.flatMap((r) => rowWorks(r, services))) {
    const texts = byService.get(serviceId) ?? []
    if (!texts.includes(text)) byService.set(serviceId, [...texts, text])
  }
  return byService
}

/** Every code worth offering while one is typed: the ones this despiece already has, then the ones the
 * catalog reads and the next Ens. The perforations offer themselves (`doubtOf`). */
export const knownWorks = (rows: RequirementForm[], services: AdditionalService[]): string[] => {
  const catalog = writtenWorks(services).map((s) => s.code ?? '')
  const assemblies = assembliesInUse(rows)
  return [
    ...[...worksInUse(rows, services).values()].flat(),
    ...(catalog.length ? catalog : ['RAN', 'DIV']).filter((code) => code !== PERFORATION_CODE),
    ...assemblies,
    nextAssemblyCode(assemblies),
  ]
}
