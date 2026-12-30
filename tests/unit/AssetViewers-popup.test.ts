import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte'

const pdfMocks = vi.hoisted(() => ({
  getDocument: vi.fn(),
  textLayerOptions: [] as Array<{
    textContentSource: { items?: Array<{ str?: string }> }
    container: HTMLElement
    viewport: unknown
  }>
}))

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: pdfMocks.getDocument,
  TextLayer: class {
    options: (typeof pdfMocks.textLayerOptions)[number]

    constructor(options: (typeof pdfMocks.textLayerOptions)[number]) {
      this.options = options
      pdfMocks.textLayerOptions.push(options)
    }

    async render(): Promise<void> {
      for (const item of this.options.textContentSource.items ?? []) {
        if (item.str === undefined) continue
        const span = document.createElement('span')
        span.textContent = item.str
        this.options.container.append(span)
      }
    }
  }
}))

const mockApi = {
  readBinary: vi.fn(),
  readImage: vi.fn(),
  editImage: vi.fn(),
  cancelImageEdit: vi.fn(),
  openPath: vi.fn(),
  openExternalFile: vi.fn(),
  writeToClipboard: vi.fn(),
  showConfirmation: vi.fn(),
  showMessage: vi.fn(),
  pickPdfFiles: vi.fn(),
  exportSave: vi.fn()
}
Object.defineProperty(window, 'api', { value: mockApi, writable: true })

import ImageViewer from '@renderer/components/ImageViewer.svelte'
import PdfViewer from '@renderer/components/PdfViewer.svelte'
import AssetInfoCard from '@renderer/components/AssetInfoCard.svelte'
import { activeCollectionId, collections } from '@renderer/stores/collections'

describe('asset viewers in popup windows', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    pdfMocks.getDocument.mockReset()
    pdfMocks.textLayerOptions.length = 0
    collections.set([])
    activeCollectionId.set(null)
    mockApi.readBinary.mockResolvedValue('')
    mockApi.readImage.mockResolvedValue({
      base64: '',
      mimeType: 'image/png',
      width: 640,
      height: 480,
      size: 1024,
      sha256: 'baseline',
      mtimeMs: 1
    })
    mockApi.openPath.mockResolvedValue(undefined)
    mockApi.openExternalFile.mockResolvedValue(undefined)
    mockApi.writeToClipboard.mockResolvedValue(undefined)
    mockApi.showConfirmation.mockResolvedValue(true)
    mockApi.showMessage.mockResolvedValue(undefined)
    mockApi.pickPdfFiles.mockResolvedValue([])
    mockApi.exportSave.mockResolvedValue({ saved: true, path: '/exports/result.pdf' })
    pdfMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages: 0, destroy: vi.fn() })
    })
  })

  it('loads an image from the explicit popup collection path', async () => {
    render(ImageViewer, {
      props: {
        filePath: 'assets/mockup.png',
        collectionPath: '/vault/'
      }
    })

    await waitFor(() => {
      expect(mockApi.readImage).toHaveBeenCalledWith('/vault/assets/mockup.png')
    })
    expect(screen.queryByText('No active collection')).toBeNull()

    await fireEvent.click(screen.getByRole('button', { name: 'Open in Default App' }))
    expect(mockApi.openPath).toHaveBeenCalledWith('/vault/assets/mockup.png')
  })

  it('loads a PDF from the explicit popup collection path', async () => {
    render(PdfViewer, {
      props: {
        filePath: '/documents/spec.pdf',
        collectionPath: '/vault'
      }
    })

    await waitFor(() => {
      expect(mockApi.readBinary).toHaveBeenCalledWith('/vault/documents/spec.pdf')
      expect(pdfMocks.getDocument).toHaveBeenCalled()
    })

    await fireEvent.click(screen.getByRole('button', { name: 'Open in Default App' }))
    expect(mockApi.openPath).toHaveBeenCalledWith('/vault/documents/spec.pdf')
  })

  it('adds a selectable text layer over every digital PDF page', async () => {
    const viewport = {
      width: 612,
      height: 792,
      scale: 1.5,
      rotation: 0
    }
    const getTextContent = vi.fn().mockResolvedValue({
      items: [{ str: 'Selectable PDF text' }],
      styles: {}
    })
    const renderPage = vi.fn().mockReturnValue({ promise: Promise.resolve() })
    pdfMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: vi.fn().mockReturnValue(viewport),
          getTextContent,
          render: renderPage
        }),
        destroy: vi.fn()
      })
    })

    const { container } = render(PdfViewer, {
      props: {
        filePath: 'documents/selectable.pdf',
        collectionPath: '/vault'
      }
    })

    await waitFor(() => {
      expect(screen.getByText('Selectable PDF text')).toBeTruthy()
    })

    expect(getTextContent).toHaveBeenCalledWith({
      includeMarkedContent: true,
      disableNormalization: false
    })
    expect(pdfMocks.textLayerOptions).toHaveLength(1)
    expect(pdfMocks.textLayerOptions[0].viewport).toBe(viewport)
    expect(container.querySelector('.pdf-page canvas')).toBeTruthy()
    expect(container.querySelector('.pdf-page .textLayer')).toBeTruthy()
    expect(screen.getByLabelText('Selectable text for page 1')).toBeTruthy()
  })

  it('extracts the current page through PDF.js after showing the preservation warning', async () => {
    const viewport = { width: 612, height: 792, scale: 1, rotation: 0 }
    const extractPages = vi.fn().mockResolvedValue(Uint8Array.from([37, 80, 68, 70]))
    pdfMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: vi.fn().mockReturnValue(viewport),
          getTextContent: vi.fn().mockResolvedValue({ items: [], styles: {} }),
          render: vi.fn().mockReturnValue({ promise: Promise.resolve() })
        }),
        extractPages,
        destroy: vi.fn()
      })
    })

    render(PdfViewer, {
      props: { filePath: 'documents/spec.pdf', collectionPath: '/vault' }
    })
    expect((await screen.findByRole('button', { name: 'Save PDF page to' })).textContent).toContain(
      'Save PDF Page To…'
    )
    await fireEvent.click(screen.getByRole('button', { name: 'Save PDF page to' }))

    await waitFor(() => expect(mockApi.showConfirmation).toHaveBeenCalledOnce())
    expect(mockApi.showConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Save a modified PDF?',
        message: expect.stringMatching(/digital signatures.*interactive forms.*outlines/s),
        confirmLabel: 'Continue to Save As'
      })
    )
    await waitFor(() => expect(extractPages).toHaveBeenCalledOnce())
    expect(extractPages).toHaveBeenCalledWith([
      { document: null, includePages: [0], pageIndices: [0] }
    ])
    expect(mockApi.exportSave).toHaveBeenCalledWith({
      defaultName: '/vault/documents/spec-page-1.pdf',
      content: Uint8Array.from([37, 80, 68, 70]),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
  })

  it('does not generate a PDF when the preservation warning is declined', async () => {
    mockApi.showConfirmation.mockResolvedValue(false)
    const viewport = { width: 612, height: 792, scale: 1, rotation: 0 }
    const extractPages = vi.fn()
    pdfMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: vi.fn().mockReturnValue(viewport),
          getTextContent: vi.fn().mockResolvedValue({ items: [], styles: {} }),
          render: vi.fn().mockReturnValue({ promise: Promise.resolve() })
        }),
        extractPages,
        destroy: vi.fn()
      })
    })

    render(PdfViewer, {
      props: { filePath: 'documents/spec.pdf', collectionPath: '/vault' }
    })
    await fireEvent.click(await screen.findByRole('button', { name: 'Save PDF page to' }))
    await waitFor(() => expect(mockApi.showConfirmation).toHaveBeenCalledOnce())
    expect(extractPages).not.toHaveBeenCalled()
    expect(mockApi.exportSave).not.toHaveBeenCalled()
  })

  it('appends picked PDF pages and saves a combined document', async () => {
    const toDataUrl = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/jpeg;base64,thumb')
    const viewport = { width: 612, height: 792, scale: 1, rotation: 0 }
    const page = {
      getViewport: vi.fn().mockReturnValue(viewport),
      getTextContent: vi.fn().mockResolvedValue({ items: [], styles: {} }),
      render: vi.fn().mockReturnValue({ promise: Promise.resolve() })
    }
    const extractPages = vi.fn().mockResolvedValue(Uint8Array.from([1, 2, 3]))
    const currentDocument = {
      numPages: 2,
      getPage: vi.fn().mockResolvedValue(page),
      extractPages,
      destroy: vi.fn()
    }
    const addedDocument = {
      numPages: 1,
      getPage: vi.fn().mockResolvedValue(page),
      destroy: vi.fn()
    }
    pdfMocks.getDocument
      .mockReturnValueOnce({ promise: Promise.resolve(currentDocument) })
      .mockReturnValueOnce({ promise: Promise.resolve(addedDocument) })
    const addedData = Uint8Array.from([37, 80, 68, 70, 45, 50])
    mockApi.pickPdfFiles.mockResolvedValue([{ name: 'appendix.pdf', data: addedData }])

    render(PdfViewer, {
      props: { filePath: 'documents/spec.pdf', collectionPath: '/vault' }
    })
    await fireEvent.click(await screen.findByRole('button', { name: 'Save PDF pages or merge' }))
    expect(screen.getByRole('button', { name: 'Save PDF pages or merge' }).textContent).toContain(
      'Save PDF Pages / Merge…'
    )
    expect(screen.getByRole('dialog', { name: 'Save PDF pages' })).toBeTruthy()
    expect(
      screen.getByText(/Creating a modified PDF can invalidate digital signatures/)
    ).toBeTruthy()

    await fireEvent.click(screen.getByRole('button', { name: 'Add PDFs to merge' }))
    await screen.findByText('appendix.pdf')
    await fireEvent.click(screen.getByRole('button', { name: 'Move appendix.pdf page 1 earlier' }))
    await fireEvent.click(screen.getByRole('button', { name: 'Save 3 Pages To…' }))

    await waitFor(() => expect(extractPages).toHaveBeenCalledOnce())
    const plan = extractPages.mock.calls[0]?.[0] as Array<{
      document: Uint8Array | null
      includePages: number[]
      pageIndices: number[]
    }>
    expect(plan[0]).toEqual({ document: null, includePages: [0, 1], pageIndices: [0, 2] })
    expect(plan[1].includePages).toEqual([0])
    expect(plan[1].pageIndices).toEqual([1])
    expect([...plan[1].document!]).toEqual([...addedData])
    expect(mockApi.exportSave).toHaveBeenCalledWith(
      expect.objectContaining({ defaultName: '/vault/documents/spec-merged.pdf' })
    )
    toDataUrl.mockRestore()
  })

  it('loads an external PDF object URL and opens its exact grant', async () => {
    const fetchPdf = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70])))
    const viewport = { width: 612, height: 792, scale: 1, rotation: 0 }
    pdfMocks.getDocument.mockReturnValue({
      promise: Promise.resolve({
        numPages: 1,
        getPage: vi.fn().mockResolvedValue({
          getViewport: vi.fn().mockReturnValue(viewport),
          getTextContent: vi.fn().mockResolvedValue({ items: [], styles: {} }),
          render: vi.fn().mockReturnValue({ promise: Promise.resolve() })
        }),
        extractPages: vi.fn().mockResolvedValue(Uint8Array.from([37, 80, 68, 70])),
        destroy: vi.fn()
      })
    })

    render(PdfViewer, {
      props: {
        sourceUrl: 'blob:external-pdf',
        sourcePath: '/outside/spec.pdf',
        externalId: 'grant-pdf'
      }
    })

    await waitFor(() => {
      expect(fetchPdf).toHaveBeenCalledWith('blob:external-pdf')
      expect(pdfMocks.getDocument).toHaveBeenCalled()
    })
    expect(mockApi.readBinary).not.toHaveBeenCalled()
    expect(screen.getByLabelText('External PDF preview')).toBeTruthy()

    await fireEvent.click(await screen.findByRole('button', { name: 'Open in Default App' }))
    expect(mockApi.openExternalFile).toHaveBeenCalledWith('grant-pdf')

    await fireEvent.click(await screen.findByRole('button', { name: 'Save PDF page to' }))
    await waitFor(() => expect(mockApi.exportSave).toHaveBeenCalledOnce())
    expect(mockApi.exportSave).toHaveBeenCalledWith(
      expect.objectContaining({ defaultName: '/outside/spec-page-1.pdf' })
    )
    fetchPdf.mockRestore()
  })

  it('opens generic assets using the explicit popup collection path', async () => {
    render(AssetInfoCard, {
      props: {
        filePath: '/sources/design.buzz',
        mimeCategory: 'other',
        collectionPath: '/vault/'
      }
    })

    await fireEvent.click(screen.getByRole('button', { name: /Open in Default App/ }))
    expect(mockApi.openPath).toHaveBeenCalledWith('/vault/sources/design.buzz')
  })
})
