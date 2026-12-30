import type { GraphData, GraphNode } from '../types/cli'

export interface TopicTreeNode {
  id: string
  label: string
  document: GraphNode | null
  member: boolean
  parentId: string | null
  children: string[]
  depth: number
  x: number
  y: number
  z: number
}

export interface TopicTree {
  rootId: string
  nodes: TopicTreeNode[]
  otherLinks: { source: string; target: string }[]
  memberCount: number
  maxDepth: number
}

/**
 * One document per tree, including secondary topic memberships. Each linked
 * component starts with its strongest topic match; deeper parents always
 * follow an actual document link (incoming or outgoing). The spanning forest
 * breaks cycles without inventing document relationships. Only topic-to-entry
 * edges are synthetic. Chunk graphs are folded back to their source documents.
 */
export function buildTopicTree(data: GraphData, topicId: number, includeLinked = false): TopicTree {
  const rootId = `\u0000topic-tree:${topicId}`
  const documents = new Map<string, GraphNode>()
  const pathById = new Map<string, string>()
  const scores = new Map<string, number>()
  for (const node of [...data.nodes].sort((a, b) => a.id.localeCompare(b.id))) {
    pathById.set(node.id, node.path)
    if (!documents.has(node.path)) documents.set(node.path, node)
    const index = node.custom_cluster_ids?.indexOf(topicId) ?? -1
    if (index >= 0 || node.custom_cluster_id === topicId) {
      const score = index >= 0 ? node.custom_cluster_scores?.[index] : undefined
      scores.set(
        node.path,
        Math.max(scores.get(node.path) ?? 0, Number.isFinite(score) ? score! : 0)
      )
    }
  }
  const adjacency = new Map<string, Set<string>>()
  for (const path of documents.keys()) {
    if (includeLinked || scores.has(path)) adjacency.set(path, new Set())
  }
  for (const edge of data.edges) {
    const source = pathById.get(edge.source),
      target = pathById.get(edge.target)
    if (!source || !target || source === target) continue
    if (!adjacency.has(source) || !adjacency.has(target)) continue
    adjacency.get(source)!.add(target)
    adjacency.get(target)!.add(source)
  }
  const root: TopicTreeNode = {
    id: rootId,
    label: data.custom_clusters?.find((topic) => topic.id === topicId)?.label ?? `Topic ${topicId}`,
    document: null,
    member: false,
    parentId: null,
    children: [],
    depth: 0,
    x: 0,
    y: 0,
    z: 0
  }
  const nodes = [root]
  const byId = new Map([[rootId, root]])
  const visited = new Set<string>()
  const ranked = [...scores.keys()].sort(
    (a, b) =>
      scores.get(b)! - scores.get(a)! ||
      (adjacency.get(b)?.size ?? 0) - (adjacency.get(a)?.size ?? 0) ||
      a.localeCompare(b)
  )
  for (const entry of ranked) {
    if (visited.has(entry)) continue
    visited.add(entry)
    const queue = [{ path: entry, parentId: rootId, depth: 1 }]
    for (let index = 0; index < queue.length; index++) {
      const { path, parentId, depth } = queue[index]
      const source = documents.get(path)!
      const document = { ...source, chunk_index: null }
      const node: TopicTreeNode = {
        id: path,
        label:
          data.level === 'document' && source.label
            ? source.label
            : path.split('/').pop()!.replace(/\.md$/i, ''),
        document,
        member: scores.has(path),
        parentId,
        children: [],
        depth,
        x: 0,
        y: 0,
        z: 0
      }
      nodes.push(node)
      byId.set(path, node)
      byId.get(parentId)!.children.push(path)
      for (const next of [...(adjacency.get(path) ?? [])].sort()) {
        if (visited.has(next)) continue
        visited.add(next)
        queue.push({ path: next, parentId: path, depth: depth + 1 })
      }
    }
  }
  const otherLinks: TopicTree['otherLinks'] = []
  for (const node of nodes) {
    for (const target of adjacency.get(node.id) ?? []) {
      if (node.id >= target || !byId.has(target)) continue
      if (node.parentId === target || byId.get(target)!.parentId === node.id) continue
      otherLinks.push({ source: node.id, target })
    }
  }
  otherLinks.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target))
  return {
    rootId,
    nodes,
    otherLinks,
    memberCount: scores.size,
    maxDepth: nodes.reduce((max, node) => Math.max(max, node.depth), 0)
  }
}

/** Prune collapsed/deep branches and arrange the remaining tree without forces. */
export function layoutTopicTree(
  tree: TopicTree,
  depth: number,
  collapsed: ReadonlySet<string>
): TopicTreeNode[] {
  const all = new Map(tree.nodes.map((node) => [node.id, node]))
  const visible: TopicTreeNode[] = []
  const stack = [tree.rootId]
  while (stack.length) {
    const source = all.get(stack.pop()!)!
    visible.push({ ...source })
    if (source.depth >= depth || collapsed.has(source.id)) continue
    for (let i = source.children.length - 1; i >= 0; i--) stack.push(source.children[i])
  }
  const byId = new Map(visible.map((node) => [node.id, node]))
  const leaves = visible.filter((node) => !node.children.some((id) => byId.has(id)))
  const columns = Math.ceil(Math.sqrt(leaves.length * 1.8))
  const rows = Math.ceil(leaves.length / columns)
  leaves.forEach((node, index) => {
    node.x = ((index % columns) - (Math.min(columns, leaves.length) - 1) / 2) * 100
    node.z = (Math.floor(index / columns) - (rows - 1) / 2) * 100
  })
  for (const node of [...visible].reverse()) {
    const children = node.children.flatMap((id) => byId.get(id) ?? [])
    if (children.length) {
      node.x = children.reduce((sum, child) => sum + child.x, 0) / children.length
      node.z = children.reduce((sum, child) => sum + child.z, 0) / children.length
    }
    node.y = -node.depth * 100
  }
  return visible
}
