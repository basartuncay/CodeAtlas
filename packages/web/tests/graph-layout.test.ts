import { describe, expect, it } from 'vitest';
import { computeGraphLayout } from '../lib/graph-layout';

const edge = (from: string, to: string) => ({ from, to }) as never;

describe('computeGraphLayout', () => {
  it('returns a node per module with basename label and full id', () => {
    const { nodes } = computeGraphLayout({
      moduleIds: ['src/a/b.ts', 'src/c.ts'],
      edges: [],
      cyclicModuleIds: [],
    });
    expect(nodes.map((n) => [n.id, n.data.label, n.data.fullId])).toEqual([
      ['src/a/b.ts', 'b.ts', 'src/a/b.ts'],
      ['src/c.ts', 'c.ts', 'src/c.ts'],
    ]);
  });

  it('drops edges whose endpoint is not a known module (would crash react-flow)', () => {
    const { edges } = computeGraphLayout({
      moduleIds: ['a.ts', 'b.ts'],
      edges: [edge('a.ts', 'b.ts'), edge('a.ts', 'ghost.ts'), edge('ghost.ts', 'b.ts')],
      cyclicModuleIds: [],
    });
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: 'a.ts', target: 'b.ts', animated: false });
  });

  it('marks cycle members and only cycle-internal edges as highlighted', () => {
    const { nodes, edges } = computeGraphLayout({
      moduleIds: ['a.ts', 'b.ts', 'c.ts'],
      edges: [edge('a.ts', 'b.ts'), edge('b.ts', 'a.ts'), edge('b.ts', 'c.ts')],
      cyclicModuleIds: ['a.ts', 'b.ts'],
    });
    expect(nodes.map((n) => n.data.inCycle)).toEqual([true, true, false]);
    expect(edges.map((e) => e.animated)).toEqual([true, true, false]);
  });

  it('lays out left-to-right: dependency target is to the right of its source', () => {
    const { nodes } = computeGraphLayout({
      moduleIds: ['a.ts', 'b.ts'],
      edges: [edge('a.ts', 'b.ts')],
      cyclicModuleIds: [],
    });
    expect(nodes[1].position.x).toBeGreaterThan(nodes[0].position.x);
  });

  it('handles an empty graph', () => {
    expect(computeGraphLayout({ moduleIds: [], edges: [], cyclicModuleIds: [] })).toEqual({
      nodes: [],
      edges: [],
    });
  });

  it('keeps hostile file names as inert data', () => {
    const id = 'src/<img src=x onerror=alert(1)>.ts';
    const { nodes } = computeGraphLayout({ moduleIds: [id], edges: [], cyclicModuleIds: [] });
    expect(nodes[0].data.label).toBe('<img src=x onerror=alert(1)>.ts');
  });
});
