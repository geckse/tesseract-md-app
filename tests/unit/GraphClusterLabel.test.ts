import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/svelte'
import GraphClusterLabel from '@renderer/components/GraphClusterLabel.svelte'
import GraphClusterControls from '@renderer/components/GraphClusterControls.svelte'

afterEach(cleanup)

function label(overrides: { groupKind?: 'cluster' | 'topic'; moveCount?: number } = {}) {
  const props = {
    label: 'Research',
    count: 17,
    x: 100,
    y: 100,
    width: 160,
    color: '#00e5ff',
    pinned: true,
    muted: false,
    onclick: vi.fn(),
    onrelease: vi.fn(),
    ondragstart: vi.fn(),
    ondragmove: vi.fn(),
    ondragend: vi.fn(),
    onnudge: vi.fn(),
    onhover: vi.fn(),
    ...overrides
  }
  const result = render(GraphClusterLabel, { props })
  const handle = result.getByRole('button', { name: 'Research, 17 documents, position pinned' })
  Object.assign(handle, { setPointerCapture: vi.fn() })
  return { ...result, props, handle }
}

async function pointer(element: HTMLElement, type: string, x: number, y: number) {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
    cancelable: true
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  await fireEvent(element, event)
}

describe('cluster label interaction', () => {
  it('distinguishes all topic members from the documents moved with the label', async () => {
    const { handle, props } = label({ groupKind: 'topic', moveCount: 9 })
    expect(handle.getAttribute('title')).toContain(
      'Click to highlight all 17 documents. Drag or use arrow keys to move the 9 documents grouped here.'
    )
    await fireEvent.click(handle)
    expect(props.onclick).toHaveBeenCalledOnce()
    await pointer(handle, 'pointerdown', 100, 100)
    await pointer(handle, 'pointermove', 160, 120)
    await pointer(handle, 'pointerup', 160, 120)
    expect(props.ondragend).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('distinguishes clicking from dragging and suppresses the click after a drag', async () => {
    const { handle, props } = label()
    await pointer(handle, 'pointerdown', 100, 100)
    await pointer(handle, 'pointermove', 101, 101)
    await pointer(handle, 'pointerup', 101, 101)
    await fireEvent.click(handle)
    expect(props.onclick).toHaveBeenCalledOnce()
    expect(props.ondragstart).not.toHaveBeenCalled()

    await pointer(handle, 'pointerdown', 100, 100)
    await pointer(handle, 'pointermove', 160, 120)
    await pointer(handle, 'pointerup', 160, 120)
    await fireEvent.click(handle)
    expect(props.ondragstart).toHaveBeenCalledWith(100, 100)
    expect(props.ondragmove).toHaveBeenCalledWith(160, 120)
    expect(props.ondragend).toHaveBeenCalledWith(false)
    expect(props.onclick).toHaveBeenCalledOnce()
  })

  it('cancels interrupted gestures and supports keyboard nudging and releasing', async () => {
    const { handle, props, getByRole } = label()
    await pointer(handle, 'pointerdown', 100, 100)
    await pointer(handle, 'pointermove', 130, 100)
    await fireEvent.keyDown(handle, { key: 'Escape' })
    await pointer(handle, 'pointercancel', 130, 100)
    expect(props.ondragend).toHaveBeenCalledExactlyOnceWith(true)
    await fireEvent.keyDown(handle, { key: 'ArrowRight' })
    await fireEvent.keyDown(handle, { key: 'ArrowUp', shiftKey: true })
    expect(props.onnudge.mock.calls).toEqual([
      [15, 0],
      [0, -50]
    ])
    await fireEvent.click(getByRole('button', { name: 'Release position of Research' }))
    expect(props.onrelease).toHaveBeenCalledOnce()
  })

  it('continues a drag after label placement releases DOM pointer capture', async () => {
    const { handle, props } = label()
    await pointer(handle, 'pointerdown', 100, 100)
    await pointer(handle, 'pointermove', 120, 130)
    await pointer(handle, 'lostpointercapture', 120, 130)
    await pointer(handle, 'pointermove', 150, 160)
    await pointer(handle, 'pointerup', 150, 160)
    expect(props.ondragend).toHaveBeenCalledExactlyOnceWith(false)
    expect(props.ondragmove).toHaveBeenLastCalledWith(150, 160)
  })

  it.each(['cluster', 'topic'] as const)(
    'exposes %s spacing, undo, and reset as native controls',
    async (groupKind) => {
      const props = {
        groupKind,
        spacing: 55,
        pinnedCount: 1,
        canUndo: false,
        disabled: false,
        status: '',
        onspacing: vi.fn(),
        onundo: vi.fn(),
        onreset: vi.fn()
      }
      const { getByRole, getByText } = render(GraphClusterControls, { props })
      await fireEvent.click(getByText('Arrange'))
      const slider = getByRole('slider', {
        name: groupKind === 'topic' ? 'Topic spacing' : 'Cluster spacing'
      })
      if (groupKind === 'topic') {
        expect(getByText(/Notes are placed with their strongest topic/)).toBeTruthy()
      }
      await fireEvent.change(slider, { target: { value: '100' } })
      expect(props.onspacing).toHaveBeenCalledWith(100)
      expect(
        (getByRole('button', { name: 'Undo arrangement' }) as HTMLButtonElement).disabled
      ).toBe(true)
      await fireEvent.click(getByRole('button', { name: 'Reset arrangement' }))
      expect(props.onreset).toHaveBeenCalledOnce()
    }
  )
})
