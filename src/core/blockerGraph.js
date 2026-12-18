/**
 * Bounded, cycle-safe Jira dependency and blocker graph traversal engine.
 */

const BLOCKING_INWARD_RE = /(is\s+blocked\s+by|depends\s+on|waits\s+for|requires|blocked\s+by)/i;
const BLOCKING_OUTWARD_RE = /(blocks|is\s+depended\s+on\s+by|required\s+for)/i;

function computeStalledDays(updatedIso, nowMs) {
  if (!updatedIso) return 0;
  const ts = Date.parse(updatedIso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / (24 * 60 * 60 * 1000)));
}

function normalizeNodeSummary(issue, depth, nowMs) {
  const fields = issue?.fields || {};
  const statusCategoryKey = fields.status?.statusCategory?.key || 'unknown';
  const stalledDays = statusCategoryKey === 'done' ? 0 : computeStalledDays(fields.updated, nowMs);
  return {
    key: String(issue?.key || ''),
    summary: String(fields.summary || ''),
    status: String(fields.status?.name || 'Unknown'),
    statusCategory: statusCategoryKey,
    priority: String(fields.priority?.name || 'Medium'),
    assignee: fields.assignee?.displayName || 'Unassigned',
    unassigned: !fields.assignee,
    updatedAt: fields.updated || null,
    stalledDays,
    stalled: statusCategoryKey !== 'done' && (stalledDays >= 5 || !fields.assignee),
    depth,
  };
}

/**
 * Traverses upstream blockers (`is blocked by`) cleanly up to `maxDepth` (1..3) and `maxNodes` (<= 25),
 * detecting cycles, unresolved root blockers, stalled items, and immediate downstream blocked issues.
 */
export async function traceBlockerGraph(rootIssue, fetchIssueByKey, options = {}) {
  const maxDepth = Math.min(3, Math.max(1, Number.parseInt(options.maxDepth ?? 2, 10) || 2));
  const maxNodes = Math.min(25, Math.max(5, Number.parseInt(options.maxNodes ?? 20, 10) || 20));
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();

  if (!rootIssue?.key) {
    throw new Error('Root Jira issue is required for blocker traversal');
  }

  const visited = new Map();
  const edges = [];
  const cyclesDetected = [];
  const downstreamBlocked = [];
  const queue = [{ issue: rootIssue, depth: 0, path: [rootIssue.key] }];

  visited.set(rootIssue.key, normalizeNodeSummary(rootIssue, 0, nowMs));

  while (queue.length > 0 && visited.size < maxNodes) {
    const current = queue.shift();
    const issue = current.issue;
    const links = Array.isArray(issue.fields?.issuelinks) ? issue.fields.issuelinks : [];
    const subtasks = Array.isArray(issue.fields?.subtasks) ? issue.fields.subtasks : [];

    // Direct downstream impact recorded at root level
    if (current.depth === 0) {
      for (const link of links) {
        if (link.outwardIssue && BLOCKING_OUTWARD_RE.test(link.type?.outward || link.type?.name || '')) {
          downstreamBlocked.push({
            key: link.outwardIssue.key,
            summary: link.outwardIssue.fields?.summary || '',
            status: link.outwardIssue.fields?.status?.name || 'Unknown',
            statusCategory: link.outwardIssue.fields?.status?.statusCategory?.key || 'unknown',
            linkType: link.type?.outward || 'blocks',
          });
        }
      }
    }

    const upstreamCandidates = [];
    for (const link of links) {
      if (link.inwardIssue && BLOCKING_INWARD_RE.test(link.type?.inward || link.type?.name || '')) {
        upstreamCandidates.push({
          key: link.inwardIssue.key,
          relation: link.type?.inward || 'is blocked by',
          stub: link.inwardIssue,
        });
      }
    }
    // Incomplete subtasks on root count as direct delivery blockers too
    if (current.depth === 0) {
      for (const sub of subtasks) {
        if (sub.fields?.status?.statusCategory?.key !== 'done') {
          upstreamCandidates.push({
            key: sub.key,
            relation: 'incomplete subtask',
            stub: sub,
          });
        }
      }
    }

    for (const cand of upstreamCandidates) {
      edges.push({
        from: issue.key,
        to: cand.key,
        relation: cand.relation,
        depth: current.depth + 1,
      });

      if (current.path.includes(cand.key)) {
        cyclesDetected.push([...current.path, cand.key]);
        continue;
      }

      if (visited.has(cand.key) || current.depth >= maxDepth || visited.size >= maxNodes) {
        if (!visited.has(cand.key)) {
          visited.set(cand.key, normalizeNodeSummary(cand.stub, current.depth + 1, nowMs));
        }
        continue;
      }

      let targetIssue = cand.stub;
      if (typeof fetchIssueByKey === 'function') {
        try {
          const fetched = await fetchIssueByKey(cand.key);
          if (fetched?.key) targetIssue = fetched;
        } catch {
          // Keep stub metadata gracefully if upstream issue cannot be expanded further
        }
      }

      visited.set(cand.key, normalizeNodeSummary(targetIssue, current.depth + 1, nowMs));
      queue.push({
        issue: targetIssue,
        depth: current.depth + 1,
        path: [...current.path, cand.key],
      });
    }
  }

  const upstreamNodes = Array.from(visited.values()).filter((n) => n.key !== rootIssue.key);
  const unresolvedBlockers = upstreamNodes.filter((n) => n.statusCategory !== 'done');
  const unresolvedKeys = new Set(unresolvedBlockers.map((n) => n.key));

  // Root blockers are unresolved upstream nodes that do not themselves point to another unresolved upstream node
  const hasUnresolvedUpstream = new Set(
    edges.filter((e) => unresolvedKeys.has(e.from) && unresolvedKeys.has(e.to)).map((e) => e.from)
  );
  const rootBlockers = unresolvedBlockers.filter((n) => !hasUnresolvedUpstream.has(n.key));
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
