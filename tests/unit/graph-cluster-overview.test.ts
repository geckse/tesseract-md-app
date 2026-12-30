import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  aggregateClusterConnections,
  measureGraphClusters,
  GraphClusterOverviewLayer
} from '@renderer/lib/graph-cluster-overview'
import { buildGraph3DData } from '@renderer/lib/graph-3d-bridge'
import { GraphHullLayer } from '@renderer/lib/graph-hull-layer'
import { generateHarmonicPalette } from '@renderer/lib/harmonic-palette'

function fixture() {
  return buildGraph3DData(
    {
      level: 'document',
      clusters: [],
      nodes: [1, 2, 3, 4].map((id) => ({
        id: String(id),
        path: `${id}.md`,
        label: null,
        cluster_id: id < 3 ? 4 : id === 3 ? 9 : null,
        chunk_index: null
      })),
      edges: [
        [1, 2],
        [1, 3],
        [2, 3],
        [3, 1],
        [3, 4]
      ].map(([source, target]) => ({
        source: String(source),
        target: String(target),
        weight: null,
        field: null,
        context_text: null
      }))
    },
    {
      coloringMode: 'cluster',
      edgeFilter: null,
      weakThreshold: 0.3,
      level: 'document',
      clusterPalette: generateHarmonicPalette('#00e5ff', 12),
      customClusterPalette: generateHarmonicPalette('#00ff55', 12),
      edgePalette: generateHarmonicPalette('#0055ff', 12)
    }
  )
}

describe('3D cluster overview', () => {
  it('combines only visible cross-cluster links, preserving internal and unassigned links', () => {
    const data = fixture()
    const memberships = new Map([
      ['1', 4],
      ['2', 4],
      ['3', 9]
    ])
    const overview = aggregateClusterConnections(
      data.links,
      memberships,
      (link) => link.source !== '2'
    )
    expect(overview.connections).toEqual([{ source: 4, target: 9, count: 2 }])
    expect(overview.combined.size).toBe(2)
    expect(overview.combined.has(data.links[0])).toBe(false)
    expect(overview.combined.has(data.links[4])).toBe(false)
    expect(data.links).toHaveLength(5)
  })

  it('measures actual cluster sizes and updates one 3D connection buffer as clusters move', () => {
    const data = fixture()
    data.nodes.forEach((node, index) => {
      node.x = index * 10
      node.y = index * 20
      node.z = index * 30
    })
    const groups = measureGraphClusters(data.nodes, (node) => node.cluster_id)
    expect(groups.get(4)).toMatchObject({ x: 5, y: 10, z: 15, count: 2 })
    expect(groups.get(4)!.radius).toBeGreaterThan(20)
    const layer = new GraphClusterOverviewLayer()
    layer.setConnections([{ source: 4, target: 9, count: 3 }], () => '#00e5ff')
    layer.syncPositions(groups)
    const positions = layer.object.geometry.getAttribute('position')
    expect(Array.from(positions.array)).toEqual([5, 10, 15, 20, 40, 60])
    groups.get(4)!.z = 150
    layer.syncPositions(groups)
    expect(positions.getZ(0)).toBe(150)
    layer.dispose()
  })

  it('uses a single faint shell and boundary, translates without rebuilding, and disposes both', () => {
    const layer = new GraphHullLayer()
    layer.update([
      {
        id: 4,
        label: 'Research',
        color: '#00e5ff',
        simple: true,
        points: [
          { nodeId: 'a', x: 0, y: 0, z: 0 },
          { nodeId: 'b', x: 30, y: 0, z: 15 }
        ]
      }
    ])
    const group = layer.group.children[0]
    const mesh = group.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>
    const boundary = group.children[1] as THREE.LineSegments<
      THREE.BufferGeometry,
      THREE.LineBasicMaterial
    >
    expect(group.children).toHaveLength(2)
    expect(mesh.material.opacity).toBeLessThan(0.05)
    const meshDispose = vi.spyOn(mesh.geometry, 'dispose'),
      boundaryDispose = vi.spyOn(boundary.geometry, 'dispose')
    layer.translate(4, 20, 10, -30)
    expect(layer.centroids()[0]).toMatchObject({ x: 35, y: 10, z: -22.5 })
    expect(meshDispose).not.toHaveBeenCalled()
    const opacity = boundary.material.opacity
    layer.setHighlightedGroup(4)
    expect(boundary.material.opacity).toBeGreaterThan(opacity)
    layer.dispose()
    expect(meshDispose).toHaveBeenCalledOnce()
    expect(boundaryDispose).toHaveBeenCalledOnce()
  })
})
