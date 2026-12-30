import * as THREE from 'three'
import type { Graph3DNode, Graph3DLink } from './graph-3d-bridge'
import type { GraphHullId } from './graph-hull-layer'

export interface ClusterGeometry {
  id: GraphHullId
  x: number
  y: number
  z: number
  radius: number
  count: number
  nodes: Graph3DNode[]
}

export function measureGraphClusters(
  nodes: readonly Graph3DNode[],
  groupId: (node: Graph3DNode) => GraphHullId | null
): Map<GraphHullId, ClusterGeometry> {
  const groups = new Map<GraphHullId, ClusterGeometry>()
  for (const node of nodes) {
    const id = groupId(node)
    if (id == null) continue
    let group = groups.get(id)
    if (!group) {
      group = { id, x: 0, y: 0, z: 0, radius: 0, count: 0, nodes: [] }
      groups.set(id, group)
    }
    group.nodes.push(node)
    group.x += node.x ?? 0
    group.y += node.y ?? 0
    group.z += node.z ?? 0
  }
  for (const group of groups.values()) {
    group.x /= group.nodes.length
    group.y /= group.nodes.length
    group.z /= group.nodes.length
    group.count = new Set(group.nodes.map((node) => node.path)).size
    for (const node of group.nodes) {
      group.radius = Math.max(
        group.radius,
        Math.hypot((node.x ?? 0) - group.x, (node.y ?? 0) - group.y, (node.z ?? 0) - group.z) + 8
      )
    }
  }
  return groups
}

export interface ClusterConnection {
  source: GraphHullId
  target: GraphHullId
  count: number
}

export function aggregateClusterConnections(
  links: readonly Graph3DLink[],
  memberships: ReadonlyMap<string, GraphHullId>,
  visible: (link: Graph3DLink) => boolean
): { connections: ClusterConnection[]; combined: Set<Graph3DLink> } {
  const pairs = new Map<string, ClusterConnection>()
  const combined = new Set<Graph3DLink>()
  for (const link of links) {
    if (!visible(link)) continue
    const source = memberships.get(link.source),
      target = memberships.get(link.target)
    if (source == null || target == null || source === target) continue
    const ids = [source, target].sort((a, b) => String(a).localeCompare(String(b)))
    const key = JSON.stringify(ids)
    const pair = pairs.get(key)
    if (pair) pair.count++
    else pairs.set(key, { source: ids[0], target: ids[1], count: 1 })
    combined.add(link)
  }
  return { connections: [...pairs.values()], combined }
}

/** One draw call for connections between groups. Original topology stays available for detail/picking. */
export class GraphClusterOverviewLayer {
  readonly object = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.45,
      depthWrite: false
    })
  )
  connections: ClusterConnection[] = []

  constructor() {
    this.object.name = 'clusterOverviewConnections'
    this.object.frustumCulled = false
  }

  setConnections(connections: ClusterConnection[], color: (id: GraphHullId) => string): void {
    this.connections = connections
    const colors = new Float32Array(connections.length * 6)
    connections.forEach((connection, index) => {
      const strength = Math.min(1, 0.4 + Math.log2(connection.count + 1) * 0.12)
      new THREE.Color(color(connection.source)).multiplyScalar(strength).toArray(colors, index * 6)
      new THREE.Color(color(connection.target))
        .multiplyScalar(strength)
        .toArray(colors, index * 6 + 3)
    })
    this.object.geometry.dispose()
    this.object.geometry = new THREE.BufferGeometry()
    this.object.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(connections.length * 6), 3).setUsage(
        THREE.DynamicDrawUsage
      )
    )
    this.object.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }

  syncPositions(groups: ReadonlyMap<GraphHullId, ClusterGeometry>): void {
    const positions = this.object.geometry.getAttribute('position') as
      THREE.BufferAttribute | undefined
    if (!positions) return
    this.connections.forEach((connection, index) => {
      const source = groups.get(connection.source),
        target = groups.get(connection.target)
      positions.setXYZ(index * 2, source?.x ?? 0, source?.y ?? 0, source?.z ?? 0)
      positions.setXYZ(index * 2 + 1, target?.x ?? 0, target?.y ?? 0, target?.z ?? 0)
    })
    positions.needsUpdate = true
  }

  dispose(): void {
    this.object.removeFromParent()
    this.object.geometry.dispose()
    this.object.material.dispose()
  }
}
