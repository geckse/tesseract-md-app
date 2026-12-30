import type { GraphLayoutGroupAnchor } from './graph-layout-protocol'
import type { GraphPositionStorage } from './graph-position-cache'

export interface ClusterArrangement {
  anchors: GraphLayoutGroupAnchor[]
  spacing: number
}

export function clusterArrangementKey(
  collection: string,
  shard: string | null,
  path: string | null,
  level: string,
  mode: string
): string {
  return `tesseract.cluster-arrangement.v1:${JSON.stringify([collection, shard, path, level, mode])}`
}

export function readClusterArrangement(
  storage: GraphPositionStorage | null,
  key: string
): ClusterArrangement {
  const fallback = { anchors: [], spacing: 55 }
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
    if (!value || typeof value !== 'object' || !('anchors' in value) || !('spacing' in value))
      return fallback
    if (
      !Array.isArray(value.anchors) ||
      typeof value.spacing !== 'number' ||
      !Number.isFinite(value.spacing)
    )
      return fallback
    const anchors: GraphLayoutGroupAnchor[] = []
    const seen = new Set<string | number>()
    for (const anchor of value.anchors) {
      if (!anchor || typeof anchor !== 'object') continue
      if (
        typeof anchor.id !== 'string' &&
        !(typeof anchor.id === 'number' && Number.isFinite(anchor.id))
      )
        continue
      if (![anchor.x, anchor.y, anchor.z].every((v) => typeof v === 'number' && Number.isFinite(v)))
        continue
      if (seen.has(anchor.id)) continue
      seen.add(anchor.id)
      anchors.push({ id: anchor.id, x: anchor.x, y: anchor.y, z: anchor.z })
    }
    return { anchors, spacing: Math.max(20, Math.min(160, value.spacing)) }
  } catch {
    return fallback
  }
}

export function saveClusterArrangement(
  storage: GraphPositionStorage | null,
  key: string,
  arrangement: ClusterArrangement
): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(arrangement))
    return true
  } catch {
    return false
  }
}

export interface ClusterLabelCandidate {
  id: string | number
  label: string
  x: number
  y: number
  count: number
  pinned: boolean
  priority: number
}
export interface ClusterLabelPlacement extends ClusterLabelCandidate {
  anchorX: number
  anchorY: number
  width: number
}

/** Stable candidate order and a fixed search order keep labels from swapping places on camera movement. */
export function placeClusterLabels(
  candidates: ClusterLabelCandidate[],
  width: number,
  height: number,
  obstacles: readonly { left: number; right: number; top: number; bottom: number }[] = []
): ClusterLabelPlacement[] {
  const occupied = [...obstacles]
  const result: ClusterLabelPlacement[] = []
  const ranked = [...candidates].sort(
    (a, b) =>
      b.priority - a.priority ||
      String(a.id).localeCompare(String(b.id), undefined, { numeric: true })
  )
  for (const item of ranked) {
    if (
      ![item.x, item.y].every(Number.isFinite) ||
      item.x < 0 ||
      item.x > width ||
      item.y < 0 ||
      item.y > height
    )
      continue
    const labelWidth = Math.min(
      240,
      Math.max(110, item.label.length * 7 + 65 + (item.pinned ? 24 : 0)),
      width - 24
    )
    if (labelWidth < 70 || height < 70) continue
    let placed = false
    for (let ring = 0; ring <= 5 && !placed; ring++) {
      const offsets =
        ring === 0
          ? [[0, -26]]
          : [
              [0, -26 - ring * 36],
              [0, 26 + ring * 36],
              [ring * 55, -26],
              [-ring * 55, -26]
            ]
      for (const [dx, dy] of offsets) {
        const x = Math.max(labelWidth / 2 + 8, Math.min(width - labelWidth / 2 - 8, item.x + dx))
        const y = Math.max(20, Math.min(height - 20, item.y + dy))
        const box = {
          left: x - labelWidth / 2 - 4,
          right: x + labelWidth / 2 + 4,
          top: y - 18,
          bottom: y + 18
        }
        if (
          occupied.some(
            (other) =>
              box.left < other.right &&
              box.right > other.left &&
              box.top < other.bottom &&
              box.bottom > other.top
          )
        )
          continue
        occupied.push(box)
        result.push({ ...item, x, y, anchorX: item.x, anchorY: item.y, width: labelWidth })
        placed = true
        break
      }
    }
  }
  return result
}
