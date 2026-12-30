export const PDF_EDIT_WARNING =
  'Creating a modified PDF can invalidate digital signatures and may not preserve interactive forms, outlines or bookmarks, attachments, annotations, scripts, and other document-level metadata. The original PDF will not be changed.'

export interface PdfOrganizerSource {
  id: string
  name: string
  /** `null` identifies the PDF already open in PDF.js. */
  data: Uint8Array | null
}

export interface PdfOrganizerPage {
  id: string
  sourceId: string
  sourceName: string
  /** Zero-based page index in the source PDF. */
  pageIndex: number
  thumbnailUrl: string | null
}

export interface PdfExtractionPageInfo {
  document: Uint8Array | null
  includePages: number[]
  /** Final zero-based positions, supported by the installed PDF.js extractor. */
  pageIndices: number[]
}

/**
 * Convert the organizer's visible order into one PDF.js extractPages entry per
 * source. PDF.js visits each source in its natural page order, so pageIndices
 * maps those pages back to their final organizer positions without repeatedly
 * parsing an added PDF.
 */
export function buildPdfExtractionPlan(
  pages: PdfOrganizerPage[],
  sources: PdfOrganizerSource[]
): PdfExtractionPageInfo[] {
  const sourceById = new Map(sources.map((source) => [source.id, source]))
  const selectedBySource = new Map<
    string,
    Array<{ pageIndex: number; outputIndex: number; sourceName: string }>
  >()

  for (const [outputIndex, page] of pages.entries()) {
    const source = sourceById.get(page.sourceId)
    if (!source) throw new Error(`PDF source is unavailable: ${page.sourceName}`)
    const selected = selectedBySource.get(page.sourceId) ?? []
    if (selected.some((entry) => entry.pageIndex === page.pageIndex)) {
      throw new Error(`${page.sourceName} page ${page.pageIndex + 1} was included more than once`)
    }
    selected.push({ pageIndex: page.pageIndex, outputIndex, sourceName: page.sourceName })
    selectedBySource.set(page.sourceId, selected)
  }

  const plan: PdfExtractionPageInfo[] = []
  for (const source of sources) {
    const selected = selectedBySource.get(source.id)
    if (!selected) continue
    selected.sort((a, b) => a.pageIndex - b.pageIndex)
    plan.push({
      document: source.data,
      includePages: selected.map((page) => page.pageIndex),
      pageIndices: selected.map((page) => page.outputIndex)
    })
  }
  return plan
}

export function pdfOutputName(
  sourceName: string,
  selectedPages: PdfOrganizerPage[],
  hasAddedPdfs: boolean
): string {
  const fileName = sourceName.split(/[\\/]/).at(-1) || 'document.pdf'
  const baseName = fileName.replace(/\.pdf$/i, '') || 'document'

  if (hasAddedPdfs) return `${baseName}-merged.pdf`
  if (selectedPages.length === 1) {
    return `${baseName}-page-${selectedPages[0].pageIndex + 1}.pdf`
  }
  return `${baseName}-pages.pdf`
}

/** Keep Save As in the source PDF's folder without exposing filesystem APIs. */
export function pdfDefaultSavePath(outputName: string, sourcePath?: string | null): string {
  if (!sourcePath) return outputName
  const separatorIndex = Math.max(sourcePath.lastIndexOf('/'), sourcePath.lastIndexOf('\\'))
  if (separatorIndex < 0) return outputName
  return `${sourcePath.slice(0, separatorIndex + 1)}${outputName}`
}
