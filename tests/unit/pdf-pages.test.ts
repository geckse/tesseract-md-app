import { describe, expect, it } from 'vitest'
import {
  PDF_EDIT_WARNING,
  buildPdfExtractionPlan,
  pdfDefaultSavePath,
  pdfOutputName,
  type PdfOrganizerPage,
  type PdfOrganizerSource
} from '../../src/renderer/lib/pdf-pages'

function page(
  id: string,
  sourceId: string,
  sourceName: string,
  pageIndex: number
): PdfOrganizerPage {
  return { id, sourceId, sourceName, pageIndex, thumbnailUrl: null }
}

describe('PDF page extraction planning', () => {
  it('maps source-natural pages to their interleaved organizer positions', () => {
    const addedData = Uint8Array.from([37, 80, 68, 70])
    const sources: PdfOrganizerSource[] = [
      { id: 'current', name: 'report.pdf', data: null },
      { id: 'added', name: 'appendix.pdf', data: addedData }
    ]

    const plan = buildPdfExtractionPlan(
      [
        page('a', 'current', 'report.pdf', 2),
        page('b', 'current', 'report.pdf', 0),
        page('c', 'added', 'appendix.pdf', 1),
        page('d', 'current', 'report.pdf', 3)
      ],
      sources
    )

    expect(plan).toEqual([
      { document: null, includePages: [0, 2, 3], pageIndices: [1, 0, 3] },
      { document: addedData, includePages: [1], pageIndices: [2] }
    ])
  })

  it('rejects a page whose source is no longer available', () => {
    expect(() => buildPdfExtractionPlan([page('missing:0', 'missing', 'gone.pdf', 0)], [])).toThrow(
      'PDF source is unavailable: gone.pdf'
    )
  })

  it('uses page-aware extraction and merge filenames', () => {
    const selected = [page('current:1', 'current', 'Quarterly Report.PDF', 1)]
    expect(pdfOutputName('/docs/Quarterly Report.PDF', selected, false)).toBe(
      'Quarterly Report-page-2.pdf'
    )
    expect(pdfOutputName('/docs/Quarterly Report.PDF', selected, true)).toBe(
      'Quarterly Report-merged.pdf'
    )
    expect(
      pdfOutputName('report.pdf', [...selected, page('current:2', 'current', 'x', 2)], false)
    ).toBe('report-pages.pdf')
  })

  it('starts Save As beside the source PDF on macOS and Windows paths', () => {
    expect(pdfDefaultSavePath('report-page-2.pdf', '/vault/reports/report.pdf')).toBe(
      '/vault/reports/report-page-2.pdf'
    )
    expect(pdfDefaultSavePath('report-pages.pdf', 'C:\\Notes\\reports\\report.pdf')).toBe(
      'C:\\Notes\\reports\\report-pages.pdf'
    )
    expect(pdfDefaultSavePath('document-pages.pdf', null)).toBe('document-pages.pdf')
  })

  it('warns about signatures and document-level features while promising Save As behavior', () => {
    expect(PDF_EDIT_WARNING).toMatch(/digital signatures/)
    expect(PDF_EDIT_WARNING).toMatch(/interactive forms/)
    expect(PDF_EDIT_WARNING).toMatch(/outlines or bookmarks/)
    expect(PDF_EDIT_WARNING).toMatch(/original PDF will not be changed/)
  })
})
