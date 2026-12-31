// The shop's own work on a cut-list piece, written by the seller as a code the workshop already
// knows. Since 2026-12-30 the works are a list (`RequirementInput.work`), flattened to one text on an
// order (`workText`); the four codes are how every quote and order before kept them, and
// `assemblyCode` is still how an ensamble names its rows. A piece with any of them is what gives the order the "Adicionales"
// activity, and the bander's floors count exactly those pieces.
//
// The API's field names, in the order every surface prints them. The words match the backend's
// `workshop_codes_line` (optimizations/labels.py), so the PDF and the order detail read alike; the
// operator's board prints the codes bare (`workshopCodesBare`).
export type WorkshopCodeField = 'hingingCode' | 'groovingCode' | 'assemblyCode' | 'divisionCode'

export const WORKSHOP_CODES: { field: WorkshopCodeField; label: string; abbr: string }[] = [
  { field: 'hingingCode', label: 'Abisagrado', abbr: 'Abis' },
  { field: 'groovingCode', label: 'Ranurado', abbr: 'Ran' },
  { field: 'assemblyCode', label: 'Ensamble', abbr: 'Ens' },
  { field: 'divisionCode', label: 'División', abbr: 'Div' },
]

// Mirrors the API's `max_length`, so the input stops where the server would refuse.
export const WORKSHOP_CODE_MAX_LENGTH = 32

export type WorkshopCodes = Partial<Record<WorkshopCodeField | 'workText', string | null>>

// "2P (L) · Ens E1", or "Abis B2 · Ran R1" on an order from before the works: the works as typed,
// then each code after the service it belongs to (alone it would not say whether the piece is hinged
// or grooved). '' for a piece with none.
export const workshopCodesLine = (codes: WorkshopCodes): string =>
  [
    codes.workText?.trim(),
    ...WORKSHOP_CODES.map(
      ({ field, abbr }) => codes[field]?.trim() && `${abbr} ${codes[field]?.trim()}`,
    ),
  ]
    .filter(Boolean)
    .join(' · ')

// The codes alone, "B2 · R1", in the same order. For the operator's board: the shop already knows
// what each code means, and on a piece drawn a few centimetres wide the service word is the part
// that costs legibility without adding any.
export const workshopCodesBare = (codes: WorkshopCodes): string =>
  [codes.workText?.trim(), ...WORKSHOP_CODES.map(({ field }) => codes[field]?.trim())]
    .filter(Boolean)
    .join(' · ')

export const hasWorkshopCodes = (codes: WorkshopCodes): boolean => !!workshopCodesBare(codes)
