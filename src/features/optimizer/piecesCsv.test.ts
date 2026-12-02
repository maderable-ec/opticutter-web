import { describe, expect, it } from 'vitest'
import { emptyMaterial, emptyRequirement, sidesFromNotation } from './optimizerForm'
import { parsePieces, requirementsToCsv, rowsToTsv } from './piecesCsv'

describe('parsePieces', () => {
  it('skips the header and reads the Prioridad slot past', () => {
    const csv = [
      'Material,Largo,Ancho,Cantidad,Prioridad,Etiqueta,Rotar',
      'Melamina Blanca,800,600,4,1,Puerta,sí',
    ].join('\n')
    const { rows, warnings } = parsePieces(csv)
    expect(warnings).toEqual([])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      materialText: 'Melamina Blanca',
      height: 800,
      width: 600,
      quantity: 4,
      label: 'Puerta',
      canRotate: true,
    })
  })

  it('reads a spreadsheet paste with decimal commas', () => {
    const { rows } = parsePieces('MDF\t800,5\t600\t2\t\t\tno')
    expect(rows[0]).toMatchObject({ height: 800.5, width: 600, quantity: 2, canRotate: false })
  })

  it('reads the banding off the Etiqueta the way the workshop program writes it', () => {
    const { rows, canto } = parsePieces('MDF;800;600;3;;2L1C CS Lateral;no')
    expect(rows[0]?.canto?.notation).toBe('2L1C')
    expect(rows[0]?.canto?.bandType).toBe('Soft')
    expect(rows[0]?.label).toBe('Lateral')
    expect(canto.banded).toBe(3)
  })

  it('dedupes material names regardless of case and accents', () => {
    const { materialTexts } = parsePieces('Melamina,1,1,1\nmelámina,2,2,1')
    expect(materialTexts).toHaveLength(1)
    expect(materialTexts[0]?.count).toBe(2)
  })

  it('warns about a row with invalid measures', () => {
    const { warnings } = parsePieces('MDF,0,600,1')
    expect(warnings).toEqual(['Fila 1: medidas inválidas (largo/ancho).'])
  })
})

// The client template (the API's `pieces_spreadsheet.TEMPLATE_COLUMNS`): read by its header, with the
// banding in its own Canto and Tipo de canto columns.
describe('parsePieces with a header it can map by name', () => {
  const TEMPLATE_HEADER = [
    'Material',
    'Largo (mm)',
    'Ancho (mm)',
    'Cantidad',
    'Descripción',
    'Canto',
    'Tipo de canto',
    'Rotar',
  ]

  it('reads the client template, Canto and type from their own columns', () => {
    const tsv = rowsToTsv([
      TEMPLATE_HEADER,
      ['Melamina blanca (MEL18)', '720', '560', '2', 'Lateral', '2L1C', 'CS', 'no'],
      ['Melamina blanca (MEL18)', '300', '400', '', '1L tapa', '', '', 'sí'],
    ])
    const { rows, warnings } = parsePieces(tsv)
    expect(warnings).toEqual([])
    expect(rows[0]).toMatchObject({
      materialText: 'Melamina blanca (MEL18)',
      height: 720,
      width: 560,
      quantity: 2,
      label: 'Lateral',
      canRotate: false,
    })
    expect(rows[0]?.canto?.notation).toBe('2L1C')
    expect(rows[0]?.canto?.bandType).toBe('Soft')
    // With a Canto column the description is only a name, never read as banding.
    expect(rows[1]).toMatchObject({ label: '1L tapa', quantity: 1, canRotate: true })
    expect(rows[1]?.canto).toBeUndefined()
  })

  it('takes the columns in any order and leaves out the ones that are missing', () => {
    const { rows } = parsePieces('Ancho;Largo;Material\n560;720;MDF')
    expect(rows[0]).toMatchObject({ materialText: 'MDF', height: 720, width: 560, quantity: 1 })
  })

  it('warns about a Canto it cannot read and imports the row without it', () => {
    const tsv = rowsToTsv([TEMPLATE_HEADER, ['MDF', '720', '560', '1', 'Puerta', 'todos', '', '']])
    const { rows, warnings } = parsePieces(tsv)
    expect(rows[0]?.canto).toBeUndefined()
    expect(warnings).toEqual([
      'Fila 2: el canto «todos» no se entiende (usa 1L, 2L1C, 4L… y CS o CD).',
    ])
  })

  it('reads the workshop program header exactly as by position', () => {
    const body = 'MDF,800,600,3,,2L1C CS Lateral,sí'
    const withHeader = parsePieces(
      `Material,Largo,Ancho,Cantidad,Prioridad,Etiqueta,Rotar\n${body}`,
    )
    const positional = parsePieces(body)
    // Same rows; only the line number differs (the header takes the first line).
    expect(withHeader.rows.map((r) => ({ ...r, lineNo: 0 }))).toEqual(
      positional.rows.map((r) => ({ ...r, lineNo: 0 })),
    )
  })
})

describe('rowsToTsv', () => {
  it('quotes a cell with a quote so it reads back whole', () => {
    const { rows } = parsePieces(rowsToTsv([['MDF', '720', '560', '1', '', 'Puerta 18"', 'no']]))
    expect(rows[0]?.label).toBe('Puerta 18"')
  })
})

describe('requirementsToCsv', () => {
  it('exports a list that re-imports with its banding', () => {
    const material = { ...emptyMaterial(), label: 'Melamina, blanca' }
    const piece = {
      ...emptyRequirement(material.uid),
      height: 720,
      width: 350,
      quantity: 2,
      label: 'Lateral',
      canRotate: true,
      edgeBanding: { productId: '', sides: sidesFromNotation('1L1C'), bandType: 'Hard' as const },
    }
    const csv = requirementsToCsv([piece], [material], [])
    const { rows } = parsePieces(csv)
    expect(rows[0]).toMatchObject({
      materialText: 'Melamina, blanca',
      height: 720,
      width: 350,
      quantity: 2,
      label: 'Lateral',
      canRotate: true,
    })
    expect(rows[0]?.canto?.notation).toBe('1L1C')
    expect(rows[0]?.canto?.bandType).toBe('Hard')
  })
})
