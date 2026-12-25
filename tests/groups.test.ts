import { describe, expect, it } from 'vitest';
import { graphSchema } from '../src/shared/graph.js';
import { applyOps, diffOps, opsSchema } from '../src/shared/ops.js';
import { graph } from './helpers.js';

describe('named groups', () => {
  it('survive saving and reach other editors, both ways', () => {
    const before = graphSchema.parse(graph(['a', 'b']));
    const after = { ...before, nodes: before.nodes.map((n) => ({ ...n, group: 'Services' })) };
    expect(graphSchema.parse(after).nodes[0]!.group).toBe('Services');
    const grouped = applyOps(before, opsSchema.parse(diffOps(before, after)));
    expect(grouped.nodes.map((n) => n.group)).toEqual(['Services', 'Services']);
    const ungrouped = applyOps(grouped, opsSchema.parse(diffOps(grouped, before)));
    expect('group' in ungrouped.nodes[0]!).toBe(false);
  });
});
