/**
 * Deterministic Spec-to-Issue Drift, Comment Scope Creep, and Ship Readiness Engine.
 * Produces structured findings with exact quotes, numeric mismatches, and citations.
 */

import { extractStructuredRequirements, normalizeSpace } from './parsers.js';

function conceptOverlap(tokensA, tokensB) {
  if (!tokensA?.length || !tokensB?.length) return { shared: [], jaccard: 0, containment: 0 };
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const shared = [];
  for (const t of setA) {
    if (setB.has(t)) shared.push(t);
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union > 0 ? shared.length / union : 0;
  const minLen = Math.min(setA.size, setB.size);
  const containment = minLen > 0 ? shared.length / minLen : 0;
  return { shared, jaccard, containment };
}

function unitsCompatible(cA, cB) {
  const gA = cA.unitGroup || cA.unit || '';
  const gB = cB.unitGroup || cB.unit || '';
  if (!gA && !gB) return true;
  return gA === gB;
}

function valuesEqual(cA, cB) {
  const vA = Number.isFinite(cA.normalizedValue) ? cA.normalizedValue : cA.value;
  const vB = Number.isFinite(cB.normalizedValue) ? cB.normalizedValue : cB.value;
  return Math.abs(vA - vB) < 1e-6;
}

function findBestCandidate(req, candidates) {
  let best = null;
  for (const cand of candidates) {
    const ov = conceptOverlap(req.tokens, cand.tokens);
    if (!best || ov.shared.length > best.ov.shared.length || (ov.shared.length === best.ov.shared.length && ov.containment > best.ov.containment)) {
      best = { cand, ov };
    }
  }
  return best;
}

/**
 * Compares linked/discovered Confluence specifications against Jira Issue requirements,
 * recent Jira comments, and blocker graph state.
 */
export function analyzeSpecDrift({
  issueContext,
  confluenceSpecs = [],
  blockerGraph = null,
  nowMs = Date.now(),
}) {
  const findings = [];
  let driftScore = 0;

  const issueReqs = extractStructuredRequirements(
    issueContext.clauses || [],
    'JIRA_ISSUE',
    { issueKey: issueContext.key, updatedAt: issueContext.updatedAt }
  );

  const commentClauses = [];
  for (const c of issueContext.comments || []) {
    for (const cl of c.clauses || []) {
      commentClauses.push({
        ...cl,
        commentId: c.id,
        author: c.author,
        updatedAt: c.updatedAt,
      });
    }
  }
  const commentReqs = commentClauses.flatMap((cl) =>
    extractStructuredRequirements([cl], 'JIRA_COMMENT', {
      issueKey: issueContext.key,
      commentId: cl.commentId,
      author: cl.author,
      updatedAt: cl.updatedAt,
    })
  );

  const allJiraSignals = [...issueReqs, ...commentReqs];
  const specReqs = [];
  for (const spec of confluenceSpecs) {
    const parsedReqs = extractStructuredRequirements(spec.clauses || [], 'CONFLUENCE_SPEC', {
      pageId: spec.id,
      pageTitle: spec.title,
      pageUrl: spec.url,
      versionNumber: spec.versionNumber,
      updatedAt: spec.updatedAt,
      discoveryMode: spec.discoveryMode || 'LINKED',
    });
    specReqs.push(...parsedReqs);
  }

  // 1. Spec Link & Discovery check
  if (confluenceSpecs.length === 0) {
    findings.push({
      id: 'UNLINKED_CONFLUENCE_SPEC',
      severity: 'HIGH',
      title: 'No linked or matching Confluence specification found',
      detail: `Jira issue ${issueContext.key} has no Confluence Remote Link, inline Confluence card, or CQL title match.`,
      specQuote: null,
      issueQuote: normalizeSpace(issueContext.summary),
      citation: issueContext.key,
    });
    driftScore += 25;
  } else if (confluenceSpecs.every((s) => s.discoveryMode === 'CQL_FALLBACK')) {
    findings.push({
      id: 'IMPLICIT_SPEC_DISCOVERY_ONLY',
      severity: 'MEDIUM',
      title: 'Confluence spec found via keyword search, not explicitly linked',
      detail: `Add an explicit Confluence page link on ${issueContext.key} so engineers always read "${confluenceSpecs[0].title}".`,
      specQuote: confluenceSpecs[0].title,
      issueQuote: normalizeSpace(issueContext.summary),
      citation: `Confluence #${confluenceSpecs[0].id} (v${confluenceSpecs[0].versionNumber ?? '?'})`,
    });
    driftScore += 12;
  }

  // 2. Compare each Spec requirement against Jira issue + comments
  let missingCount = 0;
  let polarityConflictCount = 0;
  let numericMismatchCount = 0;

  for (const req of specReqs) {
    const best = findBestCandidate(req, allJiraSignals);

    // 2a. Check numeric mismatches across overlapping Jira signals
    let matchedNumericConflict = false;
    for (const sNum of req.numericClaims) {
      for (const sig of allJiraSignals) {
        const sigOverlap = conceptOverlap(req.tokens, sig.tokens);
        if (sigOverlap.shared.length < 2) continue;
        for (const jNum of sig.numericClaims) {
          const numOverlap = conceptOverlap(sNum.topicTokens, jNum.topicTokens);
          if (numOverlap.shared.length >= 1 && unitsCompatible(sNum, jNum) && !valuesEqual(sNum, jNum)) {
            matchedNumericConflict = true;
            if (numericMismatchCount < 4) {
              numericMismatchCount += 1;
              findings.push({
                id: 'NUMERIC_THRESHOLD_MISMATCH',
                severity: 'HIGH',
                title: `Threshold mismatch (${sNum.raw} in spec vs ${jNum.raw} in ${sig.sourceKind === 'JIRA_COMMENT' ? 'comment' : 'issue'})`,
                detail: `Confluence "${req.sourceMeta.pageTitle}" specifies ${sNum.raw}, whereas ${sig.sourceKind === 'JIRA_COMMENT' ? `comment by ${sig.sourceMeta.author}` : issueContext.key} states ${jNum.raw}.`,
                specQuote: req.text,
                issueQuote: sig.text,
                citation: `Confluence "${req.sourceMeta.pageTitle}" v${req.sourceMeta.versionNumber ?? '?'} vs ${issueContext.key}`,
              });
              driftScore += 20;
            }
          }
        }
      }
    }

    // 2b. Check polarity contradiction (e.g., Spec "read-only / never" vs Issue/Comment "enable write / allow")
    const hasStrongOverlap = best && (best.ov.shared.length >= 2 && (best.ov.containment >= 0.34 || best.ov.jaccard >= 0.2));
    if (hasStrongOverlap && best.cand.polarity !== req.polarity) {
      const isDirectConflict =
        (req.polarity === 'PROHIBITION' && best.cand.polarity === 'ALLOW_MUTATION') ||
        (req.polarity === 'ALLOW_MUTATION' && best.cand.polarity === 'PROHIBITION');
      if (isDirectConflict && polarityConflictCount < 4) {
        polarityConflictCount += 1;
        findings.push({
          id: 'POLARITY_CONTRADICTION',
          severity: 'CRITICAL',
          title: `Requirement contradiction (${req.polarity} in spec vs ${best.cand.polarity} in ${best.cand.sourceKind === 'JIRA_COMMENT' ? 'comment' : 'issue'})`,
          detail: `Shared terms [${best.ov.shared.join(', ')}] appear with conflicting rules between Confluence spec and ${best.cand.sourceKind === 'JIRA_COMMENT' ? `comment by ${best.cand.author || best.cand.sourceMeta?.author}` : issueContext.key}.`,
          specQuote: req.text,
          issueQuote: best.cand.text,
          citation: `Confluence "${req.sourceMeta.pageTitle}" v${req.sourceMeta.versionNumber ?? '?'} vs ${issueContext.key}`,
        });
        driftScore += 28;
        continue;
      }
    }

    // 2c. Missing normative spec rule in Jira description + comments
    if (!matchedNumericConflict && req.isNormative && (!best || best.ov.shared.length < 2 || best.ov.containment < 0.25)) {
      if (missingCount < 5) {
        missingCount += 1;
        findings.push({
          id: 'MISSING_REQUIREMENT',
          severity: req.polarity === 'PROHIBITION' ? 'HIGH' : 'MEDIUM',
          title: `Spec ${req.polarity.toLowerCase()} missing from Jira ticket`,
          detail: `Confluence section "${req.section}" requires this guardrail/criterion, which has no clear coverage on ${issueContext.key}.`,
          specQuote: req.text,
          issueQuote: best?.ov.shared.length ? `Closest partial mention: "${best.cand.text}"` : 'No matching clause in Jira description or comments',
          citation: `Confluence "${req.sourceMeta.pageTitle}" -> ${req.section}`,
        });
        driftScore += req.polarity === 'PROHIBITION' ? 16 : 12;
      }
    }
  }

  // 3. Comment Scope Creep check (normative comment rule absent from both Jira description & Confluence Spec)
  const baselinePool = [...issueReqs, ...specReqs];
  let scopeCreepCount = 0;
  for (const creq of commentReqs) {
    if (!creq.isNormative && creq.numericClaims.length === 0) continue;
    const bestBase = findBestCandidate(creq, baselinePool);
    const matchesExisting = bestBase && bestBase.ov.shared.length >= 2 && bestBase.ov.containment >= 0.3;
    if (!matchesExisting && scopeCreepCount < 4) {
      scopeCreepCount += 1;
      findings.push({
        id: 'COMMENT_SCOPE_CREEP',
        severity: 'MEDIUM',
        title: `Undocumented requirement added in Jira comment (${creq.sourceMeta.author || 'Commenter'})`,
        detail: `A Jira comment introduces a new constraint/scope item not captured in either the Issue Description or Confluence Specification.`,
        specQuote: 'Absent from linked Confluence Specification & Issue Description',
        issueQuote: creq.text,
        citation: `${issueContext.key} comment (${creq.sourceMeta.author || 'User'})`,
      });
      driftScore += 12;
    }
  }

  // 4. Stale Spec lag check
  if (confluenceSpecs.length > 0 && issueContext.updatedAt) {
    const issueTs = Date.parse(issueContext.updatedAt);
    const latestSpecTs = Math.max(...confluenceSpecs.map((s) => Date.parse(s.updatedAt || '') || 0));
    const lagHours = latestSpecTs > 0 && Number.isFinite(issueTs) ? (issueTs - latestSpecTs) / (60 * 60 * 1000) : 0;
    if (lagHours >= 48 && findings.length > 0) {
      findings.push({
        id: 'STALE_SPEC_LAG',
        severity: 'LOW',
        title: `Confluence spec trails Jira updates by ${Math.floor(lagHours / 24)}d`,
        detail: `Jira issue ${issueContext.key} was modified after Confluence "${confluenceSpecs[0].title}" while requirement drift remains unresolved.`,
        specQuote: `Last spec update: ${confluenceSpecs[0].updatedAt || 'unknown'}`,
        issueQuote: `Last issue update: ${issueContext.updatedAt}`,
        citation: `Confluence #${confluenceSpecs[0].id}`,
      });
      driftScore += 6;
    }
  }

  // 5. Blocker graph penalties
  const unresolvedBlockers = blockerGraph?.unresolvedBlockers || [];
  const cyclesDetected = blockerGraph?.cyclesDetected || [];
  if (cyclesDetected.length > 0) {
    findings.push({
      id: 'CYCLIC_BLOCKER_CHAIN',
      severity: 'CRITICAL',
      title: `Cyclic Jira dependency detected (${cyclesDetected[0].join(' -> ')})`,
      detail: 'Circular blocker links prevent clear execution ordering.',
      specQuote: null,
      issueQuote: cyclesDetected[0].join(' -> '),
      citation: issueContext.key,
    });
    driftScore += 25;
  }
  if (unresolvedBlockers.length > 0) {
    const hasHighOrStalled = unresolvedBlockers.some((b) => b.stalled || /high/i.test(b.priority));
    findings.push({
      id: 'UNRESOLVED_BLOCKERS',
      severity: hasHighOrStalled ? 'CRITICAL' : 'HIGH',
      title: `${unresolvedBlockers.length} unresolved upstream blocker(s) holding ${issueContext.key}`,
      detail: unresolvedBlockers.map((b) => `${b.key} [${b.status}, ${b.assignee}${b.stalled ? `, stalled ${b.stalledDays}d` : ''}]`).join('; '),
      specQuote: null,
      issueQuote: unresolvedBlockers.map((b) => `${b.key}: ${b.summary}`).join(' | '),
      citation: `${issueContext.key} dependency graph`,
    });
    driftScore += Math.min(30, unresolvedBlockers.length * 14);
  }

  const boundedScore = Math.min(100, Math.max(0, driftScore));
  const hasCritical = findings.some((f) => f.severity === 'CRITICAL');
  const hasHigh = findings.some((f) => f.severity === 'HIGH');

  let readinessStatus = 'READY';
  if (unresolvedBlockers.length > 0 || cyclesDetected.length > 0 || (hasCritical && boundedScore >= 40)) {
    readinessStatus = 'BLOCKED';
  } else if (boundedScore >= 20 || hasCritical || hasHigh) {
    readinessStatus = 'REVIEW_DRIFT';
  }

  return {
    issueKey: issueContext.key,
    issueSummary: issueContext.summary,
    issueStatus: issueContext.status,
    readinessStatus,
    driftScore: boundedScore,
    specsAnalyzed: confluenceSpecs.map((s) => ({
      id: s.id,
      title: s.title,
      url: s.url,
      versionNumber: s.versionNumber ?? null,
      updatedAt: s.updatedAt || null,
      discoveryMode: s.discoveryMode || 'LINKED',
    })),
    findingCounts: {
      total: findings.length,
      critical: findings.filter((f) => f.severity === 'CRITICAL').length,
      high: findings.filter((f) => f.severity === 'HIGH').length,
      medium: findings.filter((f) => f.severity === 'MEDIUM').length,
      low: findings.filter((f) => f.severity === 'LOW').length,
    },
    findings,
    blockerSummary: blockerGraph
      ? {
          unresolvedCount: unresolvedBlockers.length,
          stalledCount: (blockerGraph.stalledBlockers || []).length,
          cyclesCount: cyclesDetected.length,
          rootBlockers: blockerGraph.rootBlockers || [],
          downstreamBlockedCount: (blockerGraph.downstreamBlocked || []).length,
        }
      : null,
    analyzedAtUtc: new Date(nowMs).toISOString(),
  };
}
