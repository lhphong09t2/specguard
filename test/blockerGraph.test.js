import test from 'node:test';
import assert from 'node:assert/strict';

import { traceBlockerGraph } from '../src/core/blockerGraph.js';

test('BA-03: Dependency outward "depends on" / inward "is depended on by" and "unblocks" boundary handling', async () => {
  const db = {
    'ROOT-1': {
      key: 'ROOT-1',
      fields: {
        summary: 'Root Gateway',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: { displayName: 'Alice' },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [
          {
            type: { name: 'Dependency', outward: 'depends on', inward: 'is depended on by' },
            outwardIssue: { key: 'DEP-1', fields: { summary: 'Upstream KMS', status: { name: 'To Do', statusCategory: { key: 'new' } } } },
          },
          {
            type: { name: 'Dependency', outward: 'depends on', inward: 'is depended on by' },
            inwardIssue: { key: 'DOWN-1', fields: { summary: 'Downstream Billing', status: { name: 'To Do', statusCategory: { key: 'new' } } } },
          },
          {
            type: { name: 'Unblock', outward: 'unblocks', inward: 'is unblocked by' },
            outwardIssue: { key: 'REL-1', fields: { summary: 'Unrelated Release', status: { name: 'To Do', statusCategory: { key: 'new' } } } },
          },
        ],
      },
    },
    'DEP-1': {
      key: 'DEP-1',
      fields: {
        summary: 'Upstream KMS',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        priority: { name: 'Critical' },
        assignee: { displayName: 'Bob' },
        updated: '2026-12-18T00:00:00Z',
        issuelinks: [],
      },
    },
  };

  const graph = await traceBlockerGraph(db['ROOT-1'], async (k) => db[k], { nowMs: Date.parse('2026-12-20T00:00:00Z') });
  assert.equal(graph.unresolvedBlockers.length, 1);
  assert.equal(graph.unresolvedBlockers[0].key, 'DEP-1');
  assert.equal(graph.downstreamBlocked.length, 1);
  assert.equal(graph.downstreamBlocked[0].key, 'DOWN-1');
});

test('BA-04: detects non-root cycles (A->B, A->C, B<->C) and preserves deadlocked rootBlockers + maxNodes cap', async () => {
  const db = {
    'A-1': {
      key: 'A-1',
      fields: {
        summary: 'Root',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'B-1' } },
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'C-1' } },
        ],
      },
    },
    'B-1': {
      key: 'B-1',
      fields: {
        summary: 'Cycle Node B',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        assignee: { displayName: 'Eng B' },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'C-1' } }],
      },
    },
    'C-1': {
      key: 'C-1',
      fields: {
        summary: 'Cycle Node C',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        assignee: { displayName: 'Eng C' },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'B-1' } }],
      },
    },
  };

  const graph = await traceBlockerGraph(db['A-1'], async (k) => db[k], { maxDepth: 2 });
  assert.equal(graph.cyclesDetected.length, 1);
  const cycleSet = new Set(graph.cyclesDetected[0]);
  assert.ok(cycleSet.has('B-1') && cycleSet.has('C-1'));
  assert.ok(graph.rootBlockers.length >= 2);

  // maxNodes strict cap check
  const fanRoot = {
    key: 'FAN-0',
    fields: {
      summary: 'Fan Root',
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      issuelinks: Array.from({ length: 12 }, (_, i) => ({
        type: { inward: 'is blocked by' },
        inwardIssue: { key: `FAN-${i + 1}`, fields: { summary: `Child ${i + 1}`, status: { name: 'To Do', statusCategory: { key: 'new' } } } },
      })),
    },
  };
  const capped = await traceBlockerGraph(fanRoot, async () => null, { maxNodes: 5 });
  assert.equal(capped.nodesScanned, 5);
});

test('BA-05: enforces maxDepth without off-by-one overrun and does not falsely mark unfetched stubs STALLED 0d', async () => {
  const db = {
    'D-0': {
      key: 'D-0',
      fields: {
        summary: 'Depth 0',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'D-1', fields: { summary: 'Partial stub' } } }],
      },
    },
    'D-1': {
      key: 'D-1',
      fields: {
        summary: 'Depth 1',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        assignee: { displayName: 'Alice' },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'D-2', fields: { summary: 'Depth 2 should not scan' } } }],
      },
    },
  };

  const d1 = await traceBlockerGraph(db['D-0'], async (k) => db[k], { maxDepth: 1 });
  assert.equal(d1.unresolvedBlockers.length, 1);
  assert.equal(d1.unresolvedBlockers[0].key, 'D-1');

  // Unfetched stub (fetch throws/returns null) should have Unknown assignee & stalled=false
  const stubOnly = await traceBlockerGraph(db['D-0'], async () => { throw new Error('403'); }, { maxDepth: 1 });
  assert.equal(stubOnly.unresolvedBlockers[0].assignee, 'Unknown');
  assert.equal(stubOnly.unresolvedBlockers[0].stalled, false);
  assert.equal(stubOnly.stalledBlockers.length, 0);

  // maxDepth: 0 clamps cleanly to 1 (does not fall back to 2)
  const d0 = await traceBlockerGraph(db['D-0'], async (k) => db[k], { maxDepth: 0 });
  assert.equal(d0.maxDepth, 1);
  assert.equal(d0.unresolvedBlockers.length, 1);
});

test('C2: detects depth-boundary back-edge cycles at maxDepth=1 (R<->A) and multiple elementary cycles (A->B->C->A and A->C->A)', async () => {
  const depth1Db = {
    'R-1': {
      key: 'R-1',
      fields: {
        summary: 'Root',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'A-2' } }],
      },
    },
    'A-2': {
      key: 'A-2',
      fields: {
        summary: 'Neighbor A',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        updated: '2026-12-19T00:00:00Z',
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'R-1' } }],
      },
    },
  };
  const g1 = await traceBlockerGraph(depth1Db['R-1'], async (k) => depth1Db[k], { maxDepth: 1 });
  assert.ok(g1.cyclesDetected.length >= 1, `Expected R-1<->A-2 cycle at maxDepth=1, got ${JSON.stringify(g1.cyclesDetected)}`);

  const multiDb = {
    'M-A': {
      key: 'M-A',
      fields: {
        summary: 'A',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'M-B' } },
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'M-C' } },
        ],
      },
    },
    'M-B': {
      key: 'M-B',
      fields: {
        summary: 'B',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'M-C' } }],
      },
    },
    'M-C': {
      key: 'M-C',
      fields: {
        summary: 'C',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'M-A' } }],
      },
    },
  };
  const gm = await traceBlockerGraph(multiDb['M-A'], async (k) => multiDb[k], { maxDepth: 3 });
  const cycleStrings = gm.cyclesDetected.map((c) => c.join('->'));
  assert.equal(gm.cyclesDetected.length, 2, `Expected 2 elementary cycles, got ${JSON.stringify(cycleStrings)}`);
});
