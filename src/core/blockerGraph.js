/**
 * Bounded, cycle-safe Jira dependency and blocker graph traversal engine.
 */

const UPSTREAM_LINK_RE = /\b(?:is\s+blocked\s+by|depends\s+on|waits\s+for|requires|blocked\s+by)\b/i;
const DOWNSTREAM_LINK_RE = /\b(?:blocks|is\s+depended\s+on\s+by|required\s+for)\b/i;

function computeStalledDays(updatedIso, nowMs) {
  if (!updatedIso) return 0;
  const ts = Date.parse(updatedIso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / (24 * 60 * 60 * 1000)));
}

function normalizeNodeSummary(issue, depth, nowMs, metadataComplete = true) {
  const fields = issue?.fields || {};
  const statusCategoryKey = fields.status?.statusCategory?.key || 'unknown';
  const hasAssigneeField = Object.prototype.hasOwnProperty.call(fields, 'assignee');
  const effectiveComplete = metadataComplete || (hasAssigneeField && Boolean(fields.updated));
  const stalledDays = statusCategoryKey === 'done' ? 0 : computeStalledDays(fields.updated, nowMs);
  const assignee = fields.assignee?.displayName || (effectiveComplete ? 'Unassigned' : 'Unknown');
  return {
    key: String(issue?.key || ''),
    summary: String(fields.summary || ''),
    status: String(fields.status?.name || 'Unknown'),
    statusCategory: statusCategoryKey,
    priority: String(fields.priority?.name || 'Medium'),
    assignee,
    unassigned: effectiveComplete && !fields.assignee,
    updatedAt: fields.updated || null,
    stalledDays,
    stalled: effectiveComplete && statusCategoryKey !== 'done' && (stalledDays >= 5 || !fields.assignee),
    metadataComplete: effectiveComplete,
    depth,
  };
}

function detectAllCycles(rootKey, edges) {
  const adj = new Map();
  const nodeSet = new Set();
  if (rootKey) nodeSet.add(rootKey);
  for (const e of edges) {
    nodeSet.add(e.from);
    nodeSet.add(e.to);
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e.to);
  }

  const nodes = Array.from(nodeSet);
  const idxMap = new Map(nodes.map((n, i) => [n, i]));
  const rawCycles = [];
  const seenSig = new Set();
  const MAX_CYCLES = 12;
  const MAX_STEPS = 800;
  let steps = 0;

  function canonicalCycleSig(cycleNodes) {
    let minIdx = 0;
    for (let i = 1; i < cycleNodes.length; i += 1) {
      if (cycleNodes[i] < cycleNodes[minIdx]) minIdx = i;
    }
    const rotated = [...cycleNodes.slice(minIdx), ...cycleNodes.slice(0, minIdx)];
    return rotated.join('->');
  }

  function search(startIdx, current, path, onPath) {
    if (steps >= MAX_STEPS || rawCycles.length >= MAX_CYCLES) return;
    steps += 1;
    for (const next of adj.get(current) || []) {
      if (steps >= MAX_STEPS || rawCycles.length >= MAX_CYCLES) break;
      const nIdx = idxMap.get(next);
      if (nIdx === undefined || nIdx < startIdx) continue;
      if (nIdx === startIdx) {
        const sig = canonicalCycleSig(path);
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          rawCycles.push([...path, next]);
        }
      } else if (!onPath.has(next)) {
        onPath.add(next);
        path.push(next);
        search(startIdx, next, path, onPath);
        path.pop();
        onPath.delete(next);
      }
    }
  }

  for (let i = 0; i < nodes.length && rawCycles.length < MAX_CYCLES && steps < MAX_STEPS; i += 1) {
    const start = nodes[i];
    const onPath = new Set([start]);
    search(i, start, [start], onPath);
  }
  return rawCycles;
}

/**
 * Traverses upstream blockers cleanly up to `maxDepth` (1..3) and `maxNodes` (5..25),
 * detecting dependency cycles within the bounded maxDepth/maxNodes subgraph, unresolved root blockers, stalled items, and immediate downstream blocked issues.
 */
export async function traceBlockerGraph(rootIssue, fetchIssueByKey, options = {}) {
  const rawDepth = Number(options.maxDepth);
  const maxDepth = Math.min(3, Math.max(1, options.maxDepth !== undefined && options.maxDepth !== null && Number.isFinite(rawDepth) ? Math.trunc(rawDepth) : 2));
  const rawNodes = Number(options.maxNodes);
  const maxNodes = Math.min(25, Math.max(5, options.maxNodes !== undefined && options.maxNodes !== null && Number.isFinite(rawNodes) ? Math.trunc(rawNodes) : 20));
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  if (!rootIssue?.key) {
    throw new Error('Root Jira issue is required for blocker traversal');
  }

  const visited = new Map();
  const edges = [];
  const edgeSet = new Set();
  const downstreamBlocked = [];
  const downstreamKeys = new Set();
  const queue = [{ issue: rootIssue, depth: 0, path: [rootIssue.key] }];
  const boundaryNodes = [];

  visited.set(rootIssue.key, normalizeNodeSummary(rootIssue, 0, nowMs, true));

  while (queue.length > 0 && visited.size < maxNodes) {
    const current = queue.shift();
    if (current.depth >= maxDepth) {
      boundaryNodes.push(current);
      continue;
    }

    const issue = current.issue;
    const links = Array.isArray(issue.fields?.issuelinks) ? issue.fields.issuelinks : [];
    const subtasks = Array.isArray(issue.fields?.subtasks) ? issue.fields.subtasks : [];

    const upstreamCandidates = [];
    for (const link of links) {
      const inLabel = String(link.type?.inward || '');
      const outLabel = String(link.type?.outward || '');
      const typeName = String(link.type?.name || '');

      if (link.inwardIssue?.key) {
        const label = inLabel || typeName;
        if (UPSTREAM_LINK_RE.test(label)) {
          upstreamCandidates.push({
            key: link.inwardIssue.key,
            relation: inLabel || 'is blocked by',
            stub: link.inwardIssue,
          });
        } else if (current.depth === 0 && DOWNSTREAM_LINK_RE.test(label) && !downstreamKeys.has(link.inwardIssue.key)) {
          downstreamKeys.add(link.inwardIssue.key);
          downstreamBlocked.push({
            key: link.inwardIssue.key,
            summary: link.inwardIssue.fields?.summary || '',
            status: link.inwardIssue.fields?.status?.name || 'Unknown',
            statusCategory: link.inwardIssue.fields?.status?.statusCategory?.key || 'unknown',
            linkType: inLabel || 'is depended on by',
          });
        }
      }

      if (link.outwardIssue?.key) {
        const label = outLabel || typeName;
        if (UPSTREAM_LINK_RE.test(label)) {
          upstreamCandidates.push({
            key: link.outwardIssue.key,
            relation: outLabel || 'depends on',
            stub: link.outwardIssue,
          });
        } else if (current.depth === 0 && DOWNSTREAM_LINK_RE.test(label) && !downstreamKeys.has(link.outwardIssue.key)) {
          downstreamKeys.add(link.outwardIssue.key);
          downstreamBlocked.push({
            key: link.outwardIssue.key,
            summary: link.outwardIssue.fields?.summary || '',
            status: link.outwardIssue.fields?.status?.name || 'Unknown',
            statusCategory: link.outwardIssue.fields?.status?.statusCategory?.key || 'unknown',
            linkType: outLabel || 'blocks',
          });
        }
      }
    }

    // Incomplete subtasks on root count as direct delivery blockers too
    if (current.depth === 0) {
      for (const sub of subtasks) {
        if (sub?.key && sub.fields?.status?.statusCategory?.key !== 'done') {
          upstreamCandidates.push({
            key: sub.key,
            relation: 'incomplete subtask',
            stub: sub,
          });
        }
      }
    }

    for (const cand of upstreamCandidates) {
      const edgeKey = `${issue.key}->${cand.key}`;
      if (!edgeSet.has(edgeKey)) {
        edgeSet.add(edgeKey);
        edges.push({
          from: issue.key,
          to: cand.key,
          relation: cand.relation,
          depth: current.depth + 1,
        });
      }

      if (current.path.includes(cand.key) || visited.has(cand.key)) {
        continue;
      }
      if (visited.size >= maxNodes) {
        break;
      }

      let targetIssue = cand.stub;
      let wasFetched = false;
      if (typeof fetchIssueByKey === 'function') {
        try {
          const fetched = await fetchIssueByKey(cand.key);
          if (fetched?.key) {
            targetIssue = fetched;
            wasFetched = true;
          }
        } catch {
          // Keep stub metadata gracefully if upstream issue cannot be expanded further
        }
      }

      visited.set(cand.key, normalizeNodeSummary(targetIssue, current.depth + 1, nowMs, wasFetched));
      if (current.depth + 1 < maxDepth || targetIssue.fields?.issuelinks?.length) {
        queue.push({
          issue: targetIssue,
          depth: current.depth + 1,
          path: [...current.path, cand.key],
        });
      }
    }
  }

  // Collect upstream edges from boundary nodes at depth === maxDepth back into visited without adding depth > maxDepth nodes
  const seenTailKeys = new Set();
  for (const tail of [...boundaryNodes, ...queue]) {
    if (tail.depth < maxDepth || !tail.issue?.key || seenTailKeys.has(tail.issue.key)) continue;
    seenTailKeys.add(tail.issue.key);
    const links = Array.isArray(tail.issue.fields?.issuelinks) ? tail.issue.fields.issuelinks : [];
    for (const link of links) {
      if (link.inwardIssue?.key && visited.has(link.inwardIssue.key)) {
        const label = String(link.type?.inward || link.type?.name || '');
        if (UPSTREAM_LINK_RE.test(label)) {
          const edgeKey = `${tail.issue.key}->${link.inwardIssue.key}`;
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            edges.push({
              from: tail.issue.key,
              to: link.inwardIssue.key,
              relation: link.type?.inward || 'is blocked by',
              depth: tail.depth + 1,
            });
          }
        }
      }
      if (link.outwardIssue?.key && visited.has(link.outwardIssue.key)) {
        const label = String(link.type?.outward || link.type?.name || '');
        if (UPSTREAM_LINK_RE.test(label)) {
          const edgeKey = `${tail.issue.key}->${link.outwardIssue.key}`;
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            edges.push({
              from: tail.issue.key,
              to: link.outwardIssue.key,
              relation: link.type?.outward || 'depends on',
              depth: tail.depth + 1,
            });
          }
        }
      }
    }
  }

  const cyclesDetected = detectAllCycles(rootIssue.key, edges);
  const cycleMemberKeys = new Set(cyclesDetected.flat());

  const upstreamNodes = Array.from(visited.values()).filter((n) => n.key !== rootIssue.key);
  const unresolvedBlockers = upstreamNodes.filter((n) => n.statusCategory !== 'done');
  const unresolvedKeys = new Set(unresolvedBlockers.map((n) => n.key));

  // Root blockers are unresolved upstream nodes without non-cycle unresolved upstream dependencies (plus deadlocked cycle nodes)
  const hasNonCycleUpstream = new Set(
    edges
      .filter((e) => unresolvedKeys.has(e.from) && unresolvedKeys.has(e.to) && !(cycleMemberKeys.has(e.from) && cycleMemberKeys.has(e.to)))
      .map((e) => e.from)
  );
  const rootBlockers = unresolvedBlockers.filter((n) => !hasNonCycleUpstream.has(n.key));
  const stalledBlockers = unresolvedBlockers.filter((n) => n.stalled);

  return {
    rootKey: rootIssue.key,
    maxDepth,
    nodesScanned: visited.size,
    upstreamNodes,
    unresolvedBlockers,
    rootBlockers,
    stalledBlockers,
    downstreamBlocked,
    cyclesDetected,
    edges,
  };
}
