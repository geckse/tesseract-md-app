import {
  forceCollide,
  forceLink,
  forceSimulation,
  type SimulationNodeDatum3D,
  type SimulationLinkDatum3D,
  type Simulation3D
} from 'd3-force-3d'
import type { GraphLayoutGroupAnchor, GraphLayoutLinkInput } from './graph-layout-protocol'

interface Member extends SimulationNodeDatum3D {
  id: string
  radius: number
  clusterId: string | number | null
}
interface Group extends SimulationNodeDatum3D {
  id: string | number
  members: Member[]
  radius: number
}
interface Connection extends SimulationLinkDatum3D<Group> {
  count: number
}

/** A small 3D solver for whole groups, independent of the document springs inside them. */
export class GraphClusterForce {
  private readonly groups: Group[]
  private readonly byId: Map<string | number, Group>
  private readonly simulation: Simulation3D<Group>
  private readonly collision
  private readonly links

  constructor(
    nodes: Member[],
    edges: readonly GraphLayoutLinkInput[],
    private readonly spacing: number
  ) {
    this.byId = new Map()
    const memberships = new Map<string, string | number>()
    for (const node of nodes) {
      if (node.clusterId == null) continue
      let group = this.byId.get(node.clusterId)
      if (!group) {
        group = { id: node.clusterId, members: [], radius: 0 }
        this.byId.set(group.id, group)
      }
      group.members.push(node)
      memberships.set(node.id, group.id)
    }
    this.groups = [...this.byId.values()]
    const connections = new Map<string, Connection>()
    for (const edge of edges) {
      const source = memberships.get(edge.source)
      const target = memberships.get(edge.target)
      if (source == null || target == null || source === target) continue
      const ids = [source, target].sort((a, b) => String(a).localeCompare(String(b)))
      const key = JSON.stringify(ids)
      const existing = connections.get(key)
      if (existing) existing.count++
      else connections.set(key, { source: ids[0], target: ids[1], count: 1 })
    }
    this.measure()
    this.collision = forceCollide<Group>().strength(1).iterations(3)
    this.links = forceLink<Group, Connection>([...connections.values()])
      .id((group) => group.id)
      // A thousand document links must not overpower group separation.
      .strength((edge) => Math.min(0.06, 0.012 * Math.log2(edge.count + 1)))
    this.simulation = forceSimulation(this.groups, 3)
      .stop()
      .velocityDecay(0.6)
      .force('links', this.links)
      .force('collision', this.collision)
  }

  private measure(): void {
    for (const group of this.groups) {
      const center = this.center(group)
      group.x = center.x
      group.y = center.y
      group.z = center.z
      group.radius = 12
      for (const node of group.members) {
        group.radius = Math.max(
          group.radius,
          Math.hypot((node.x ?? 0) - center.x, (node.y ?? 0) - center.y, (node.z ?? 0) - center.z) +
            node.radius +
            8
        )
      }
    }
  }

  private center(group: Group): { x: number; y: number; z: number } {
    let x = 0,
      y = 0,
      z = 0
    for (const node of group.members) {
      x += node.x ?? 0
      y += node.y ?? 0
      z += node.z ?? 0
    }
    return { x: x / group.members.length, y: y / group.members.length, z: z / group.members.length }
  }

  private translate(group: Group, x: number, y: number, z: number): void {
    const center = this.center(group)
    let movableCount = 0
    for (const node of group.members)
      if (node.fx == null && node.fy == null && node.fz == null) movableCount++
    if (!movableCount) return
    const weight = group.members.length / movableCount
    for (const node of group.members) {
      if (node.fx != null || node.fy != null || node.fz != null) continue
      node.x = (node.x ?? 0) + (x - center.x) * weight
      node.y = (node.y ?? 0) + (y - center.y) * weight
      node.z = (node.z ?? 0) + (z - center.z) * weight
    }
  }

  apply(alpha: number, strength: number): void {
    this.measure()
    this.collision.radius((group) => group.radius + this.spacing / 2)
    this.links.distance(
      (edge) => (edge.source as Group).radius + (edge.target as Group).radius + this.spacing * 1.5
    )
    this.simulation.alpha(alpha).tick()
    for (const group of this.groups) {
      this.translate(group, group.x ?? 0, group.y ?? 0, group.z ?? 0)
      for (const node of group.members) {
        node.vx = (node.vx ?? 0) + ((group.x ?? 0) - (node.x ?? 0)) * strength * alpha
        node.vy = (node.vy ?? 0) + ((group.y ?? 0) - (node.y ?? 0)) * strength * alpha
        node.vz = (node.vz ?? 0) + ((group.z ?? 0) - (node.z ?? 0)) * strength * alpha
      }
    }
  }

  setAnchors(anchors: readonly GraphLayoutGroupAnchor[]): void {
    for (const anchor of anchors) {
      if (![anchor.x, anchor.y, anchor.z].every(Number.isFinite))
        throw new Error('Cluster position must be finite')
    }
    for (const group of this.groups) {
      group.fx = null
      group.fy = null
      group.fz = null
    }
    for (const anchor of anchors) {
      const group = this.byId.get(anchor.id)
      if (!group) continue
      group.fx = anchor.x
      group.fy = anchor.y
      group.fz = anchor.z
      group.vx = 0
      group.vy = 0
      group.vz = 0
    }
    this.constrainAnchors()
  }

  constrainAnchors(): void {
    for (const group of this.groups) {
      if (group.fx == null || group.fy == null || group.fz == null) continue
      this.translate(group, group.fx, group.fy, group.fz)
    }
  }

  dispose(): void {
    this.simulation.stop()
  }
}
