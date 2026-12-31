// What a workshop code says: which work of the services catalog it is, and how many each piece takes.
// The seller writes what the shop reads (`2P (L)`, `RAN 3MM`, `DIV 2/50`); the text travels as typed
// and only the reading bills (`pieceServiceLines.ts`). The API parses nothing: it multiplies.
//
// The spellings come from the codes the shop really wrote (every distinct one is in
// `readWork.test.ts`). They are narrow on purpose: a text none of them reads still reaches the shop,
// but its tag says it has no charge, because guessing would bill the wrong service.

import type { AdditionalService } from 'src/features/services/types'
import type { WorkshopCodeField } from 'src/shared/utils/workshopCodes'
import { workshopCodesLine } from 'src/shared/utils/workshopCodes'
import type { PieceWorkForm, RequirementForm } from './optimizerForm'

const normal = (text: string): string => text.trim().replace(/\s+/g, ' ').toUpperCase()

// The four kinds of work the shop has always written, whatever the catalog calls them. Checked in
// order: división goes first because its codes carry others inside (`DIV EN 5.5CM Y 3.5CM 1L CS`).
const RULES: [WorkshopCodeField, RegExp][] = [
  // `DIV EN 4CM`, `DIV2-35MM`; or strips alone, a count and a size: `2/50MM`, `1-53 1-55`.
  ['divisionCode', /^DIV|^\d+ ?[/-] ?\d/],
  // `ENSAMBLE 30MM`, `TIRA ENSAM`, `ENS-30MM`; `E1`, `EN 30MM`; the thickness it ends up at: `36MM`.
  ['assemblyCode', /ENSAM|^ENS|^EN? ?\d|^\d+ ?MM$/],
  // `RAN R4/15MM P8`, `2PIEZAS RAN 3MM`, `R6MM/20MM`.
  ['groovingCode', /\bRAN|^R ?\d/],
  // `2P (L)`, `2P L`, `P2 (L)`, `4P`: perforations. Not `2PIEZAS`.
  ['hingingCode', /^\d+ ?P(?![ABD-KM-Z])|^P ?\d|^ABIS|^PERF/],
]

/** Which of the four kinds of work a text is, whatever the catalog calls them. */
export const kindOf = (text: string): WorkshopCodeField | null =>
  RULES.find(([, rule]) => rule.test(normal(text)))?.[0] ?? null

/** An Ens code: it names which rows are glued together, so it is not a work of its own. */
export const isAssemblyCode = (text: string): boolean => kindOf(text) === 'assemblyCode'

/** The services a piece can carry as written work: active, with a code. Not the assemblies. */
export const writtenWorks = (services: AdditionalService[]): AdditionalService[] =>
  services.filter((s) => s.isActive && s.createsWork && !!s.code)

// `2P (L)`, `2 P`, `2PL`, `P2 (L)` for the code `P`; not `2PIEZAS`. null when it is not this code, or
// says no count.
const countOf = (text: string, code: string): number | null => {
  const found =
    new RegExp(`^(\\d+) ?${code}(?=$|[^A-ZÑ]|[LC](?![A-ZÑ]))`).exec(text) ??
    new RegExp(`^${code} ?(\\d+)`).exec(text)
  return found ? Number(found[1]) : null
}

// `RAN 3MM`, `2PIEZAS RAN 3MM`, `RANURA`, `DIV2-35MM`. A short code must be a word of its own.
const names = (text: string, code: string): boolean =>
  new RegExp(`(^|[^A-ZÑ])${code}${code.length < 3 ? '(?![A-ZÑ])' : ''}`).test(text)

// Mirrors the API's cap on `units`: more is a measure, not a count.
const MAX_UNITS = 100
const usable = (n: number | null): n is number => n != null && n > 0 && n <= MAX_UNITS

/** The count a text says for a service billed by it: 2 for `2P (L)`. null when it says none. */
export const saidCount = (raw: string, { chargeBy, code }: AdditionalService): number | null => {
  const units = chargeBy === 'count' && code ? countOf(normal(raw), code) : null
  return usable(units) ? units : null
}

export interface WorkReading {
  service: AdditionalService
  // How many each piece takes: the count of `2P (L)`; 1 for a work billed any other way.
  units: number
}

/** The service a code names, or null when none reads it (or it should say a count and does not). */
export const readWork = (raw: string, services: AdditionalService[]): WorkReading | null => {
  const text = normal(raw)
  if (!text || isAssemblyCode(text)) return null
  const works = writtenWorks(services)
  // The longest code first, so `DIV` is not read by a `D`.
  for (const service of [...works].sort((a, b) => (b.code ?? '').length - (a.code ?? '').length)) {
    const code = service.code ?? ''
    if (service.chargeBy === 'count') {
      const units = countOf(text, code)
      if (usable(units)) return { service, units }
    } else if (names(text, code)) {
      return { service, units: 1 }
    }
  }
  // Written without the code, the way the shop always did (`2/50MM`, `R6MM/20MM`): the service whose
  // own code is of that kind.
  const kind = kindOf(text)
  const service =
    kind && works.find((s) => (kindOf(s.code ?? '') ?? kindOf(`1${s.code ?? ''}`)) === kind)
  if (!service) return null
  if (service.chargeBy !== 'count') return { service, units: 1 }
  const units = Number(/\d+/.exec(text)?.[0] ?? 0)
  return usable(units) ? { service, units } : null
}

// The three codes that are works like any other, in a quote from before the works were a list.
export const OLD_WORK_FIELDS = ['hingingCode', 'groovingCode', 'divisionCode'] as const
export type OldWorkField = (typeof OLD_WORK_FIELDS)[number]

export interface RowWork {
  // Where it lives in the row: an old field, or its index in `work`.
  key: OldWorkField | number
  text: string
  // What it bills. `serviceId` without a `service`: one the catalog no longer has.
  serviceId: string
  service: AdditionalService | null
  units: number
}

const readEntry = (w: PieceWorkForm, services: AdditionalService[]): Omit<RowWork, 'key'> => {
  // Picked by hand or read by an earlier save: that service stands. The count does not, when the text
  // says one: the text is what the shop makes, so the bill never says another number.
  if (w.serviceId) {
    const service = services.find((s) => String(s.id) === w.serviceId) ?? null
    const units = (service && saidCount(w.text, service)) ?? w.units
    return { text: w.text, serviceId: w.serviceId, service, units }
  }
  const read = readWork(w.text, services)
  return {
    text: w.text,
    serviceId: read ? String(read.service.id) : '',
    service: read?.service ?? null,
    units: read?.units ?? 1,
  }
}

/** Every work of a row but its assembly, as today's catalog reads it; old fields included. */
export const rowWorks = (r: RequirementForm, services: AdditionalService[]): RowWork[] => [
  ...OLD_WORK_FIELDS.flatMap((key) => {
    const text = r[key]?.trim()
    return text ? [{ key, ...readEntry({ text, serviceId: '', units: 1 }, services) }] : []
  }),
  ...(r.work ?? []).map((w, key) => ({ key, ...readEntry(w, services) })),
]

/** The row's work in one line, as the order will print it: «2P (L) · RAN 3MM · Ens E1». */
export const rowWorkLine = (r: RequirementForm): string =>
  workshopCodesLine({ ...r, workText: (r.work ?? []).map((w) => w.text).join(' · ') })
