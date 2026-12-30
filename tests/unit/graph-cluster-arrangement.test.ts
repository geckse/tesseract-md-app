import { describe, expect, it } from 'vitest'
import {
  clusterArrangementKey,
  readClusterArrangement,
  saveClusterArrangement,
  placeClusterLabels
} from '@renderer/lib/graph-cluster-arrangement'
import { GraphLayoutEngine } from '@renderer/lib/graph-layout-engine'
import { GraphLayoutWorkerController } from '@renderer/lib/graph-layout-worker-controller'
import type { GraphLayoutEvent, GraphLayoutNodeInput } from '@renderer/lib/graph-layout-protocol'

describe('cluster arrangements', () => {
  it('persists anchors independently from topology, isolated by collection, Shard, path, level, and mode', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value)
      },
      removeItem: (key: string) => {
        values.delete(key)
      }
    }
    const key = clusterArrangementKey('vault', null, null, 'document', 'cluster')
    const arrangement = { anchors: [{ id: 'cluster:21', x: 23, y: -7, z: 81 }], spacing: 80 }
    expect(saveClusterArrangement(storage, key, arrangement)).toBe(true)
    expect(readClusterArrangement(storage, key)).toEqual(arrangement)
    for (const other of [
      clusterArrangementKey('other', null, null, 'document', 'cluster'),
      clusterArrangementKey('vault', 'shard', null, 'document', 'cluster'),
      clusterArrangementKey('vault', null, 'docs', 'document', 'cluster'),
      clusterArrangementKey('vault', null, null, 'chunk', 'cluster'),
      clusterArrangementKey('vault', null, null, 'document', 'custom-cluster')
    ])
      expect(readClusterArrangement(storage, other).anchors).toEqual([])
  })

  it('rejects corrupt saved positions and handles unavailable storage', () => {
    const storage = {
      getItem: () =>
        JSON.stringify({
          spacing: 999,
          anchors: [
            { id: 'cluster:1', x: 'bad', y: 2, z: 3 },
            { id: 'cluster:2', x: 1, y: 2, z: 3 }
          ]
        }),
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {}
    }
    expect(readClusterArrangement(storage, 'key')).toEqual({
      spacing: 160,
      anchors: [{ id: 'cluster:2', x: 1, y: 2, z: 3 }]
    })
    expect(saveClusterArrangement(storage, 'key', { spacing: 55, anchors: [] })).toBe(false)
    expect(readClusterArrangement(null, 'key')).toEqual({ spacing: 55, anchors: [] })
  })

  it('places overlapping labels separately and deterministically, retaining their true anchors', () => {
    const candidates = Array.from({ length: 5 }, (_, id) => ({
      id,
      x: 300,
      y: 240,
      label: `Cluster ${id}`,
      count: 20,
      pinned: false,
      priority: 0
    }))
    const labels = placeClusterLabels(candidates, 800, 600)
    expect(labels).toHaveLength(5)
    expect(placeClusterLabels([...candidates].reverse(), 800, 600)).toEqual(labels)
    for (const label of labels) {
      expect([label.anchorX, label.anchorY]).toEqual([300, 240])
      for (const other of labels) {
        if (label === other) continue
        expect(
          Math.abs(label.x - other.x) >= (label.width + other.width) / 2 + 8 ||
            Math.abs(label.y - other.y) >= 36
        ).toBe(true)
      }
    }
  })
})

function groupedNodes(): GraphLayoutNodeInput[] {
  return Array.from({ length: 32 }, (_, index) => ({
    id: `n${index}`,
    clusterId: index < 16 ? 'cluster:1' : 'cluster:9',
    x: (index % 4) * 8,
    y: (Math.floor(index / 4) % 4) * 8,
    z: (index % 3) * 7,
    radius: 3,
    charge: -100
  }))
}
function groupBounds(positions: Float32Array, start: number, end: number) {
  const center = [0, 0, 0]
  for (let i = start; i < end; i++)
    for (let axis = 0; axis < 3; axis++) center[axis] += positions[i * 3 + axis] / (end - start)
  let radius = 0
  for (let i = start; i < end; i++)
    radius = Math.max(
      radius,
      Math.hypot(...center.map((value, axis) => positions[i * 3 + axis] - value))
    )
  return { center, radius }
}

describe('whole-cluster 3D layout', () => {
  it('separates intersecting clusters even with hundreds of inter-cluster links', () => {
    const nodes = groupedNodes()
    const links = nodes
      .slice(0, 16)
      .flatMap((source) =>
        nodes.slice(16).map((target) => ({ source: source.id, target: target.id, strength: 0 }))
      )
    const engine = new GraphLayoutEngine({
      nodes,
      links,
      settings: {
        clusterSpacing: 60,
        clusterStrength: 0.15,
        centerStrength: 0,
        collisionStrength: 0.7
      }
    })
    engine.tick(400)
    const positions = engine.positions()
    const a = groupBounds(positions, 0, 16),
      b = groupBounds(positions, 16, 32)
    const gap =
      Math.hypot(...a.center.map((value, axis) => value - b.center[axis])) - a.radius - b.radius
    expect(gap).toBeGreaterThan(50)
    expect(
      new Set(Array.from(positions).filter((_, index) => index % 3 === 2)).size
    ).toBeGreaterThan(8)
    engine.dispose()
  })

  it('holds a moved center through settling, reheating, new members, and release', () => {
    const nodes = groupedNodes()
    nodes.splice(16, 0, { id: 'new', clusterId: 'cluster:1', x: 0, y: 0, z: 0 })
    const anchor = { id: 'cluster:1', x: 300, y: -180, z: 270 }
    const engine = new GraphLayoutEngine({
      nodes,
      links: [],
      groupAnchors: [anchor],
      settings: { clusterSpacing: 75, clusterStrength: 0.15, centerStrength: 0 }
    })
    const check = () => {
      const center = groupBounds(engine.positions(), 0, 17).center
      expect(center[0]).toBeCloseTo(anchor.x, 3)
      expect(center[1]).toBeCloseTo(anchor.y, 3)
      expect(center[2]).toBeCloseTo(anchor.z, 3)
    }
    check()
    engine.tick(400)
    check()
    engine.reheat(0.5)
    engine.tick(200)
    check()
    engine.setGroupAnchors([])
    engine.reheat(0.5)
    engine.tick(200)
    expect(groupBounds(engine.positions(), 0, 17).center).not.toEqual([
      anchor.x,
      anchor.y,
      anchor.z
    ])
    engine.dispose()
  })

  it('applies a group drop atomically in the worker and can undo the anchor', () => {
    const events: GraphLayoutEvent[] = []
    const controller = new GraphLayoutWorkerController(
      { postMessage: (message) => events.push(message) },
      { schedule: () => () => {} }
    )
    controller.handle({
      type: 'initialize',
      requestId: 1,
      revision: 'v',
      nodes: [
        { id: 'a', clusterId: 'cluster:1' },
        { id: 'b', clusterId: 'cluster:1' }
      ],
      links: [],
      settings: { clusterSpacing: 55, centerStrength: 0 },
      initialPositions: new Float32Array([-10, 0, 0, 10, 0, 0]),
      autoStart: false
    })
    controller.handle({
      type: 'arrange-groups',
      requestId: 2,
      anchors: [{ id: 'cluster:1', x: 100, y: 30, z: -40 }],
      positions: new Float32Array([90, 30, -40, 110, 30, -40])
    })
    const drop = events.find((event) => event.type === 'snapshot')
    expect(drop).toMatchObject({ positions: new Float32Array([90, 30, -40, 110, 30, -40]) })
    if (drop?.type === 'snapshot')
      controller.handle({
        type: 'snapshot-ack',
        requestId: 3,
        revision: 'v',
        sequence: drop.sequence
      })
    controller.handle({
      type: 'arrange-groups',
      requestId: 4,
      anchors: [],
      positions: new Float32Array([-10, 0, 0, 10, 0, 0])
    })
    expect(events.filter((event) => event.type === 'snapshot').at(-1)).toMatchObject({
      positions: new Float32Array([-10, 0, 0, 10, 0, 0])
    })
    expect(events.some((event) => event.type === 'error')).toBe(false)
    controller.dispose()
  })
})
