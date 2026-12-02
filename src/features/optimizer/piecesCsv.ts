import type { BoardProduct } from 'src/features/products/types'
import { BANDTYPE_ABBR, materialLabel, notationFromSides } from './optimizerForm'
import type { MaterialForm, RequirementForm } from './optimizerForm'
import { parseCantoLabel } from './piecesCanto'
import type { ParsedCanto } from './piecesCanto'
import { downloadBlob } from 'src/shared/utils/download'
import { normalizeText } from 'src/shared/utils/text'

// Import and export for the pieces list. No dependencies: it handles paste from Excel/Sheets
// (tab-delimited), CSV files (comma or semicolon) and the XML the workshop's commercial cutting
// program writes — both of that program's formats carry the very same rows.
//
// The Etiqueta column is read as EDGE BANDING when it looks like the workshop notation
// ('1L CS', '4L CD BL'), because that is where the commercial program keeps it; see piecesCanto.ts.
// Anything else stays as the piece's own free text. The tapacanto PRODUCT is not in this format:
// it is inferred from the group's board once the material is mapped.

// The positions the parser destructures, in order. This is the workshop program's layout, not the
// editor's: the pieces table no longer has a Prioridad column, but the SLOT stays — dropping the
// fifth position would shift Etiqueta and Rotar left and misread every file already out there.
export const CSV_COLUMNS = [
  'Material',
  'Largo',
  'Ancho',
  'Cantidad',
  'Prioridad',
  'Etiqueta',
  'Rotar',
] as const

// What the import dialog prints as "columnas esperadas". Same order, but it says out loud that the
// fifth one is read past — otherwise a user goes looking in the editor for a column that only the
// file has.
export const CSV_COLUMNS_HINT = CSV_COLUMNS.map((c) =>
  c === 'Prioridad' ? 'Prioridad (se ignora)' : c,
).join(' · ')

// The columns the import knows by NAME, each with the header words that name it (compared after
// `headerKey`: lower case, no accents, no "(mm)"). A header row naming Largo AND Ancho is read by
// name, so a file may bring its columns in any order and leave some out: the client template does
// (Material · Largo (mm) · Ancho (mm) · Cantidad · Descripción · Canto · Tipo de canto · Rotar —
// `TEMPLATE_COLUMNS` in the API's `optimizations/pieces_spreadsheet.py`; a header renamed there has
// to be an alias here). Without such a header a row is positional: the workshop program's layout,
// `CSV_COLUMNS`, as it always was.
type ImportColumn =
  | 'material'
  | 'height'
  | 'width'
  | 'quantity'
  | 'priority'
  | 'label'
  | 'rotate'
  | 'canto'
  | 'bandType'
export const HEADER_ALIASES: Record<ImportColumn, string[]> = {
  material: ['material', 'tablero'],
  height: ['largo', 'alto', 'altura', 'height', 'length'],
  width: ['ancho', 'width'],
  quantity: ['cantidad', 'cant', 'cant.', 'qty', 'quantity'],
  priority: ['prioridad', 'prior', 'priority'],
  label: ['etiqueta', 'label', 'nombre', 'descripcion', 'pieza'],
  rotate: ['rotar', 'rotate', 'giro', 'girar'],
  canto: ['canto', 'cantos'],
  bandType: ['tipo de canto', 'tipo canto', 'tipo'],
}

// The workshop program's positions (`CSV_COLUMNS`), for a file with no header or an unknown one.
const POSITIONAL: Partial<Record<ImportColumn, number>> = {
  material: 0,
  height: 1,
  width: 2,
  quantity: 3,
  priority: 4,
  label: 5,
  rotate: 6,
}

// A header cell as the aliases are written: "Largo (mm)" → "largo", "Descripción" → "descripcion".
const headerKey = (cell: string): string => normalizeText(cell.replace(/\(.*?\)/g, ' '))

const COLUMN_OF = new Map<string, ImportColumn>(
  (Object.entries(HEADER_ALIASES) as [ImportColumn, string[]][]).flatMap(([column, words]) =>
    words.map((w) => [w, column] as const),
  ),
)

// Anything outside this set (including 'no', '0', 'false' and a blank cell) reads as "do not rotate".
const TRUE_WORDS = new Set(['si', 'sí', 'x', '1', 'true', 'verdadero', 'yes', '✓'])

// Converts text to a number, accepting comma as decimal separator. Returns '' if not a number.
const parseNum = (s: string): number | string => {
  const t = s.trim().replace(',', '.')
  if (t === '') return ''
  const n = Number(t)
  return Number.isFinite(n) ? n : ''
}

// Detects the delimiter: tab (spreadsheet paste) takes priority; otherwise ';' or ','.
const detectDelimiter = (text: string): string => {
  if (text.includes('\t')) return '\t'
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const semis = (firstLine.match(/;/g) ?? []).length
  const commas = (firstLine.match(/,/g) ?? []).length
  return semis > commas ? ';' : ','
}

// Splits a line respecting double-quoted fields ("a,b" stays intact) and escaped quotes ("").
const splitLine = (line: string, delimiter: string): string[] => {
  const cells: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else inQuotes = false
      } else cur += ch
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  return cells.map((c) => c.trim())
}

// Treat as a header if ≥2 cells exactly match a known word (avoids false positives
// for labels that happen to contain "alto", "ancho", etc.).
const looksLikeHeader = (cells: string[]): boolean =>
  cells.filter((c) => COLUMN_OF.has(headerKey(c))).length >= 2

// Where each column is: by name when the header names Largo and Ancho, by position otherwise.
const columnsOf = (header: string[] | null): Partial<Record<ImportColumn, number>> => {
  if (!header) return POSITIONAL
  const byName: Partial<Record<ImportColumn, number>> = {}
  header.forEach((cell, index) => {
    const column = COLUMN_OF.get(headerKey(cell))
    if (column && byName[column] === undefined) byName[column] = index
  })
  return byName.height !== undefined && byName.width !== undefined ? byName : POSITIONAL
}

// A parsed row before it is bound to a material group: it keeps the raw Material cell so the
// destination can be resolved — and overridden by the user — at confirm time. See piecesImport.ts.
export interface RawPieceRow {
  materialText: string // Material cell, '' when missing or blank
  height: number | string
  width: number | string
  quantity: number | string
  label: string
  canRotate: boolean
  lineNo: number // 1-based source line, for warnings
  // Edge banding read off the Etiqueta; absent when that text was not banding notation.
  canto?: ParsedCanto
}

// A distinct Material value found in the CSV. `key` is the accent/case-insensitive dedupe key
// (so "Melamina Blanca" and "melamina blanca" are ONE entry); `text` is the first raw spelling.
export interface CsvMaterialText {
  key: string
  text: string
  count: number // CSV rows carrying it
}

// What the Etiqueta column turned out to be, in PIECES (quantity), so the import can say what it
// did with it and which rows a human still has to look at.
export interface CantoSummary {
  banded: number // pieces that came in with edge banding
  needsReview: number // …of those, the ones carrying a family code or a mixed label
  mixed: number // pieces whose label declared more than one banding run
  familyTokens: { token: string; pieces: number }[] // e.g. [{ token: 'BL', pieces: 133 }]
}

export interface ParsedPieces {
  rows: RawPieceRow[]
  materialTexts: CsvMaterialText[] // first-appearance order
  warnings: string[] // dimension/format problems — material resolution warns from the mapping UI
  canto: CantoSummary
}

// Splits an imported Etiqueta into edge banding and the piece's own text. A row that needs a human
// keeps its ORIGINAL text so it can be found later in the pieces table; a cleanly read one drops it,
// since the Canto/Tipo columns now say the same thing.
const readEtiqueta = (etiqueta: string): Pick<RawPieceRow, 'label' | 'canto'> => {
  const canto = parseCantoLabel(etiqueta)
  if (!canto) return { label: etiqueta }
  return { label: canto.needsReview ? etiqueta : canto.leftover, canto }
}

const summarizeCanto = (rows: RawPieceRow[]): CantoSummary => {
  const familyPieces = new Map<string, number>()
  let banded = 0
  let needsReview = 0
  let mixed = 0
  for (const row of rows) {
    const canto = row.canto
    if (!canto || canto.notation === '—') continue
    const pieces = Number(row.quantity) || 1
    banded += pieces
    if (canto.needsReview) needsReview += pieces
    if (canto.mixed) mixed += pieces
    for (const token of canto.familyTokens) {
      familyPieces.set(token, (familyPieces.get(token) ?? 0) + pieces)
    }
  }
  return {
    banded,
    needsReview,
    mixed,
    familyTokens: [...familyPieces.entries()]
      .map(([token, pieces]) => ({ token, pieces }))
      .sort((a, b) => b.pieces - a.pieces),
  }
}

const emptyParse = (warnings: string[] = []): ParsedPieces => ({
  rows: [],
  materialTexts: [],
  warnings,
  canto: { banded: 0, needsReview: 0, mixed: 0, familyTokens: [] },
})

// The commercial program's XML: a flat <data><parts><row> list carrying the same fields as its CSV.
const looksLikeXml = (text: string): boolean => /^\s*(<\?xml|<data\b)/i.test(text)

const finish = (rows: RawPieceRow[], warnings: string[]): ParsedPieces => {
  const byKey = new Map<string, CsvMaterialText>()
  for (const row of rows) {
    const key = normalizeText(row.materialText)
    const seen = byKey.get(key)
    if (seen) seen.count += 1
    else byKey.set(key, { key, text: row.materialText, count: 1 })
  }
  return { rows, materialTexts: [...byKey.values()], warnings, canto: summarizeCanto(rows) }
}

// Parses the commercial program's XML. Its own <edge_band> block always ships empty — the banding
// lives in <label>, exactly like the CSV's Etiqueta — so both formats go through the same reader.
const parseXmlPieces = (text: string): ParsedPieces => {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) {
    return emptyParse(['No se pudo leer el XML: el archivo parece incompleto o dañado.'])
  }

  const warnings: string[] = []
  const rows: RawPieceRow[] = []
  const read = (row: Element, tag: string): string =>
    row.querySelector(`:scope > ${tag}`)?.textContent?.trim() ?? ''

  const xmlRows = doc.querySelectorAll('parts > row')
  if (xmlRows.length === 0) return emptyParse(['El XML no contiene piezas (<parts><row>).'])

  xmlRows.forEach((xmlRow, idx) => {
    // useit=0 marks a piece the operator disabled in the other program: it is not part of the job.
    if (read(xmlRow, 'useit') === '0') return

    const lineNo = idx + 1
    const q = parseNum(read(xmlRow, 'quantity'))
    const row: RawPieceRow = {
      materialText: read(xmlRow, 'material'),
      height: parseNum(read(xmlRow, 'length')), // Largo = alto, the first measurement
      width: parseNum(read(xmlRow, 'width')),
      quantity: q === '' ? 1 : q,
      canRotate: read(xmlRow, 'allow_rotation') === '1',
      lineNo,
      ...readEtiqueta(read(xmlRow, 'label')),
    }

    if (Number(row.height) <= 0 || Number(row.width) <= 0) {
      warnings.push(`Fila ${lineNo}: medidas inválidas (largo/ancho).`)
    }
    rows.push(row)
  })

  return finish(rows, warnings)
}

// Parses pasted or file text into raw rows. Pure: it depends on neither the form state nor the
// catalog, so it is cheap to re-run on every keystroke and never allocates material uids.
export const parsePieces = (text: string): ParsedPieces => {
  if (!text.trim()) return emptyParse()
  if (looksLikeXml(text)) return parseXmlPieces(text)

  const warnings: string[] = []
  const rows: RawPieceRow[] = []
  const delimiter = detectDelimiter(text)
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const first = lines[0] === undefined ? null : splitLine(lines[0], delimiter)
  const header = first && looksLikeHeader(first) ? first : null
  const columns = columnsOf(header)

  lines.forEach((line, idx) => {
    if (idx === 0 && header) return // skip header row
    const cells = splitLine(line, delimiter)
    // The Prioridad slot is never read: still occupied in the workshop's files, not in the editor.
    const cell = (column: ImportColumn): string => {
      const index = columns[column]
      return index === undefined ? '' : (cells[index] ?? '').trim()
    }
    const lineNo = idx + 1

    const q = parseNum(cell('quantity'))
    const rot = normalizeText(cell('rotate'))

    const row: RawPieceRow = {
      materialText: cell('material'),
      height: parseNum(cell('height')),
      width: parseNum(cell('width')),
      quantity: q === '' ? 1 : q,
      canRotate: TRUE_WORDS.has(rot),
      lineNo,
      ...(columns.canto === undefined
        ? readEtiqueta(cell('label'))
        : readCantoColumns(cell('canto'), cell('bandType'), cell('label'), lineNo, warnings)),
    }

    if (Number(row.height) <= 0 || Number(row.width) <= 0) {
      warnings.push(`Fila ${lineNo}: medidas inválidas (largo/ancho).`)
    }
    rows.push(row)
  })

  return finish(rows, warnings)
}

// A file with its own Canto column (the client template) says the banding there and the type in
// «Tipo de canto»; its Descripción is only the piece's name, never read as banding. A Canto the
// notation does not explain is reported and left out, so the row still imports.
const readCantoColumns = (
  canto: string,
  bandType: string,
  label: string,
  lineNo: number,
  warnings: string[],
): Pick<RawPieceRow, 'label' | 'canto'> => {
  if (!canto) return { label }
  const parsed = parseCantoLabel(`${canto} ${bandType}`)
  if (parsed && !parsed.leftover) return { label, canto: parsed }
  warnings.push(
    `Fila ${lineNo}: el canto «${[canto, bandType].filter(Boolean).join(' ')}» no se entiende ` +
      '(usa 1L, 2L1C, 4L… y CS o CD).',
  )
  return { label }
}

// Rows of cells (an uploaded workbook, as `POST /optimize/spreadsheet-rows` reads it) as the text a
// paste from Excel would be, so they go through the very same parser — and show in the dialog's box
// as what was read. A cell with a quote is quoted, the way `splitLine` reads it back.
export const rowsToTsv = (rows: string[][]): string =>
  rows
    .map((cells) =>
      cells.map((c) => (c.includes('"') ? `"${c.replace(/"/g, '""')}"` : c)).join('\t'),
    )
    .join('\n')

// A Material column full of numbers almost always means the CSV omitted that column: the parser is
// positional, so Largo lands in it. Used to warn instead of silently importing garbage material names.
export const looksLikeMissingMaterialColumn = (texts: CsvMaterialText[]): boolean =>
  texts.length >= 3 && texts.every((t) => t.text !== '' && parseNum(t.text) !== '')

const csvCell = (v: string | number): string => {
  const s = String(v)
  // Wrap in quotes if the value contains delimiters or quotes (standard CSV).
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// Etiqueta on the way out: the edge banding first ('1L CS'), then the piece's own text. That is the
// shape the workshop's program writes and the order parseCantoLabel reads back, so exporting and
// re-importing keeps the banding instead of dropping it. The tapacanto product stays out — it is
// re-inferred from the board.
const etiquetaFor = (r: RequirementForm): string => {
  const notation = notationFromSides(r.edgeBanding.sides, r)
  if (notation === '—') return r.label
  const abbr = r.edgeBanding.bandType ? BANDTYPE_ABBR[r.edgeBanding.bandType] : ''
  return [notation, abbr, r.label].filter(Boolean).join(' ')
}

// Serializes the current list to CSV (comma-delimited, dot decimals, rotate as sí/no).
export const requirementsToCsv = (
  requirements: RequirementForm[],
  materials: MaterialForm[],
  boards: BoardProduct[],
): string => {
  const byUid = new Map(materials.map((m) => [m.uid, m]))
  const header = CSV_COLUMNS.join(',')
  const lines = requirements.map((r) => {
    const m = byUid.get(r.materialUid)
    const matName = m ? materialLabel(m, boards) : ''
    return [
      matName,
      r.height,
      r.width,
      r.quantity,
      '', // the Prioridad slot, kept empty so the export re-imports without shifting
      etiquetaFor(r),
      r.canRotate ? 'sí' : 'no',
    ]
      .map(csvCell)
      .join(',')
  })
  return [header, ...lines].join('\n')
}

// Triggers a CSV download without external libraries (Blob + temporary anchor).
export const downloadCsv = (filename: string, csv: string): void => {
  downloadBlob(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' }), filename)
}
