import { httpClient } from 'src/shared/api/httpClient'
import { downloadBlob } from 'src/shared/utils/download'
import type { CutRules } from 'src/shared/utils/cutRules'
import type {
  LayoutCandidatesPayload,
  LayoutCandidatesResponse,
  LayoutEvaluateResponse,
  OptimizePayload,
  OptimizeResponse,
} from './types'

export const optimizerApi = {
  optimize: (data: OptimizePayload) => httpClient.post<OptimizeResponse>('/api/v1/optimize/', data),
  // The layout editor: the plan with its working adjustment, and where a piece may go. Neither
  // caches nor writes anything; the server stays the only judge of what can be cut.
  evaluateLayout: (data: OptimizePayload) =>
    httpClient.post<LayoutEvaluateResponse>('/api/v1/optimize/layout/evaluate', data),
  layoutCandidates: (data: LayoutCandidatesPayload) =>
    httpClient.post<LayoutCandidatesResponse>('/api/v1/optimize/layout/candidates', data),
  // The cut rules' millimetres (cutting settings), for the despiece's live cut size.
  cutRules: () => httpClient.get<CutRules>('/api/v1/optimize/cut-rules'),
  // The Excel template a seller hands a client to write a cut list in. Built by the server on every
  // request, because its Material list is today's active boards.
  downloadPiecesTemplate: async () =>
    downloadBlob(
      await httpClient.download('/api/v1/optimize/pieces-template'),
      'plantilla-despiece.xlsx',
    ),
  // A filled workbook (.xlsx) as rows of text, which the import reads like a paste from Excel. The
  // server only reads it: what the rows mean stays in `piecesCsv`.
  readSpreadsheetRows: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return httpClient.upload<SpreadsheetRows>('/api/v1/optimize/spreadsheet-rows', form)
  },
}

export interface SpreadsheetRows {
  sheet: string
  rows: string[][]
}
