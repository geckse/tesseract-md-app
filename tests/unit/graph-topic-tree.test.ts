import { describe, expect, it } from 'vitest'
import { buildTopicTree, layoutTopicTree } from '@renderer/lib/graph-topic-tree'
import type { GraphData, GraphNode } from '@renderer/types/cli'

function node(id: string, score = 0.5, member = true): GraphNode {
  return {
    id,
    path: `${id}.md`,
    label: id,
    cluster_id: 1,
    custom_cluster_id: member ? 9 : null,
    custom_cluster_ids: member ? [9, 21] : [],
    custom_cluster_scores: [score, score],
    chunk_index: null
  }
}
function fixture(): GraphData {
  return {
    level: 'document',
    clusters: [],
    custom_clusters: [{ id: 21, label: 'Research', member_count: 99, keywords: [] }],
    nodes: [
      node('a', 0.9),
      node('b'),
      node('c'),
      node('d'),
      node('isolated'),
      node('outside', 0, false),
      node('unrelated', 0, false)
    ],
    edges: [
      ['b', 'a'],
      ['b', 'c'],
      ['c', 'd'],
      ['b', 'd'],
      ['c', 'outside'],
      ['missing', 'a'],
      ['a', 'a']
    ].map(([source, target]) => ({ source, target, weight: 1, field: null, context_text: null }))
  }
}

describe('topic-rooted link trees', () => {
  it('uses every topic membership and attaches one entry per linked component', () => {
    const tree = buildTopicTree(fixture(), 21)
    expect(tree.memberCount).toBe(5)
    expect(tree.nodes[0].children).toEqual(['a.md', 'isolated.md'])
    expect(tree.nodes.find((n) => n.id === 'b.md')).toMatchObject({ parentId: 'a.md', depth: 2 })
    expect(tree.nodes.find((n) => n.id === 'c.md')).toMatchObject({ parentId: 'b.md', depth: 3 })
    expect(tree.nodes.find((n) => n.id === 'd.md')).toMatchObject({ parentId: 'b.md', depth: 3 })
    expect(tree.otherLinks).toEqual([{ source: 'c.md', target: 'd.md' }])
    expect(tree.nodes.map((n) => n.id)).not.toContain('outside.md')
    expect(tree.nodes.find((n) => n.id === 'a.md')?.document?.id).toBe('a')
  })

  it('can follow links outside the topic without pulling in unrelated or missing documents', () => {
    const tree = buildTopicTree(fixture(), 21, true)
    expect(tree.nodes.find((n) => n.id === 'outside.md')).toMatchObject({
      member: false,
      parentId: 'c.md',
      depth: 4
    })
    expect(tree.nodes).toHaveLength(7)
    expect(tree.memberCount).toBe(5)
    expect(tree.nodes.map((n) => n.id)).not.toContain('unrelated.md')
  })

  it('is deterministic across input order and never mutates CLI topology', () => {
    const data = fixture(),
      before = structuredClone(data)
    const tree = buildTopicTree(data, 21)
    expect(data).toEqual(before)
    data.nodes.reverse()
    data.edges.reverse()
    expect(buildTopicTree(data, 21)).toEqual(tree)
    const treeEdges = tree.nodes.filter((n) => n.parentId && n.parentId !== tree.rootId)
    for (const child of treeEdges) {
      expect(
        data.edges.some(
          (edge) =>
            [edge.source + '.md', edge.target + '.md'].includes(child.id) &&
            [edge.source + '.md', edge.target + '.md'].includes(child.parentId!)
        )
      ).toBe(true)
    }
  })

  it('folds chunks and repeated links into unique documents without inflating membership counts', () => {
    const data = fixture()
    data.level = 'chunk'
    data.nodes.push({ ...node('a#1', 0.8), path: 'a.md', chunk_index: 1 })
    data.edges.push({ source: 'a#1', target: 'b', field: null, weight: 1, context_text: null })
    const tree = buildTopicTree(data, 21)
    expect(tree.memberCount).toBe(5)
    expect(tree.nodes.filter((n) => n.document?.path === 'a.md')).toHaveLength(1)
    expect(tree.otherLinks).toHaveLength(1)
  })

  it('lays branches out in 3D and prunes descendants by depth and collapse state', () => {
    const tree = buildTopicTree(fixture(), 21, true)
    const full = layoutTopicTree(tree, 10, new Set())
    expect(full).toHaveLength(tree.nodes.length)
    expect(full.every((n) => [n.x, n.y, n.z].every(Number.isFinite))).toBe(true)
    expect(new Set(full.map((n) => n.y)).size).toBeGreaterThan(2)
    expect(layoutTopicTree(tree, 1, new Set()).map((n) => n.id)).toEqual([
      tree.rootId,
      'a.md',
      'isolated.md'
    ])
    expect(layoutTopicTree(tree, 10, new Set(['b.md'])).map((n) => n.id)).toEqual([
      tree.rootId,
      'a.md',
      'b.md',
      'isolated.md'
    ])
    expect(tree.nodes.every((n) => n.x === 0 && n.y === 0 && n.z === 0)).toBe(true)

    const wide = fixture()
    wide.edges = []
    const fan = layoutTopicTree(buildTopicTree(wide, 21), 10, new Set())
    expect(new Set(fan.map((n) => n.z)).size).toBeGreaterThan(1)
  })

  it('handles absent topics and long chains without recursive stack overflow', () => {
    expect(buildTopicTree(fixture(), 999).nodes).toHaveLength(1)
    const data = fixture()
    data.nodes = Array.from({ length: 12_000 }, (_, i) => node(String(i), i === 0 ? 1 : 0.5))
    data.edges = data.nodes
      .slice(1)
      .map((n, i) => ({
        source: data.nodes[i].id,
        target: n.id,
        field: null,
        weight: 1,
        context_text: null
      }))
    const tree = buildTopicTree(data, 21)
    expect(tree.maxDepth).toBe(12_000)
    expect(layoutTopicTree(tree, 4, new Set())).toHaveLength(5)
  })
})
