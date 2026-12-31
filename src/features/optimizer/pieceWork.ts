// The «Taller» column: one box for the shop's work on a piece (abisagrado, ranurado, ensamble,
// división), where there used to be four columns that were empty on 97 of every 100 rows. The seller
// types the code the shop reads (`2P (L)`, `RAN 3MM`, `E1`, `DIV 2/50`) and what it says decides
// which work it is — the four fields the API stores are still four (`WORKSHOP_CODES`), and the text
// is kept exactly as typed: only the workshop interprets a code.
//
// The rules come from the codes the shop really wrote (every distinct one is in `pieceWork.test.ts`).
// They are narrow on purpose: a text none of them reads is `null`, and the grid asks which work it
// is instead of guessing, because the wrong field prints the wrong word beside the code — and in
// Ensamble it would also cut the piece larger.

import {
  WORKSHOP_CODES,
  WORKSHOP_CODE_MAX_LENGTH,
  type WorkshopCodeField,
} from 'src/shared/utils/workshopCodes'
import { withAssemblyCode } from './assemblyRows'
import type { RequirementForm } from './optimizerForm'

// Checked in order, on the text uppercased with its spaces collapsed. División goes first: its codes
// carry others inside (`DIV EN 5.5CM Y 3.5CM 1L CS`).
const RULES: [WorkshopCodeField, RegExp][] = [
  // `DIV EN 4CM`, `DIV2-35MM`; or strips alone, a count and a size: `2/50MM`, `1-53 1-55`.
  ['divisionCode', /^DIV|^\d+ ?[/-] ?\d/],
  // `ENSAMBLE 30MM`, `TIRA ENSAM`, `ENS-30MM`; `E1`, `EN 30MM`; the thickness it ends up at: `36MM`.
  ['assemblyCode', /ENSAM|^ENS|^EN? ?\d|^\d+ ?MM$/],
  // `RAN R4/15MM P8`, `2PIEZAS RAN 3MM`, `R6MM/20MM`, `FILO 45°`.
  ['groovingCode', /\bRAN|^R ?\d|^FILO/],
  // `2P (L)`, `2P L`, `P2 (L)`, `4P`: perforations. Not `2PIEZAS`.
  ['hingingCode', /^\d+ ?P(?![ABD-KM-Z])|^P ?\d|^ABIS|^PERF/],
]

/** The work a code names, or null when nothing in it says. */
export const workFieldOf = (text: string): WorkshopCodeField | null => {
  const code = text.trim().replace(/\s+/g, ' ').toUpperCase()
  if (!code) return null
  return RULES.find(([, rule]) => rule.test(code))?.[0] ?? null
}

/** The row with one work written: an Ens code marks it as a layer of its assembly. */
export const withWork = (
  r: RequirementForm,
  field: WorkshopCodeField,
  text: string,
): RequirementForm => {
  const code = text.trim().slice(0, WORKSHOP_CODE_MAX_LENGTH)
  return field === 'assemblyCode' ? withAssemblyCode(r, code) : { ...r, [field]: code }
}

/** The row with the whole «Taller» cell of another one, for the fills and the pasted cell. */
export const withWorkOf = (r: RequirementForm, src: RequirementForm): RequirementForm => {
  const next = {
    ...r,
    hingingCode: src.hingingCode ?? '',
    groovingCode: src.groovingCode ?? '',
    divisionCode: src.divisionCode ?? '',
  }
  // The same Ens code is not a new one: rewriting it would mark a row from before the assembly
  // rule, and move the cut of a quote nobody meant to touch.
  const code = src.assemblyCode ?? ''
  return code === (r.assemblyCode ?? '') ? next : withAssemblyCode(next, code)
}

export interface WorkTag {
  field: WorkshopCodeField
  // «Abisagrado», for the tag's title and its accessible name.
  label: string
  code: string
}

/** The works a piece carries, in the order every surface prints them. */
export const workTags = (r: RequirementForm): WorkTag[] =>
  WORKSHOP_CODES.flatMap(({ field, label }) => {
    const code = r[field]?.trim()
    return code ? [{ field, label, code }] : []
  })

/** The distinct codes of one work already used in the despiece, in order: one click in the assistant. */
export const codesInUse = (rows: RequirementForm[], field: WorkshopCodeField): string[] => [
  ...new Set(rows.map((r) => r[field]?.trim() ?? '').filter(Boolean)),
]
