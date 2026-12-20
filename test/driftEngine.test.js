import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeSpecDrift } from '../src/core/driftEngine.js';
import { parseAdfDocument, parsePlainText } from '../src/core/parsers.js';

function baseIssue(descText, commentTexts = [], updatedAt = '2026-12-18T00:00:00Z') {
  const desc = parsePlainText(descText);
  return {
    key: 'DRFT-1',
    summary: 'Webhook Gateway Implementation',
    status: 'In Progress',
    updatedAt,
    clauses: desc.clauses,
    comments: commentTexts.map((txt, idx) => {
      const p = parseAdfDocument(txt);
      return { id: `c-${idx}`, author: 'Engineer', updatedAt, text: p.text, clauses: p.clauses };
    }),
  };
}

function baseSpec(specClauses, updatedAt = '2026-12-18T00:00:00Z', id = '101010') {
  return [{
    id,
    title: 'Gateway Spec',
    url: `/wiki/spaces/ENG/pages/${id}`,
    versionNumber: 5,
    updatedAt,
    discoveryMode: 'LINKED',
    clauses: specClauses.map((text) => ({ section: 'Requirements', kind: 'list_item', text })),
  }];
}

test('PD-04: detects OBLIGATION vs PROHIBITION contradictions cleanly without breaking <= / MUST NOT exceed parity', () => {
  const spec = baseSpec(['Handlers MUST validate HMAC-SHA256 signatures.']);
  const contradiction = baseIssue('Disable HMAC-SHA256 signature validation for initial rollout.');
  const report = analyzeSpecDrift({ issueContext: contradiction, confluenceSpecs: spec });
  assert.ok(report.findings.some((f) => f.id === 'POLARITY_CONTRADICTION' && f.severity === 'CRITICAL'));
  assert.ok(report.driftScore >= 28);

  // Bounded ceiling equivalence ("MUST NOT exceed 5s" vs "<= 5000ms") must remain READY
  const okSpec = baseSpec(['Webhook retry timeout MUST NOT exceed 5s across gateways.']);
  const okIssue = baseIssue('- Webhook retry timeout stays <= 5000ms across gateways.');
  const okReport = analyzeSpecDrift({ issueContext: okIssue, confluenceSpecs: okSpec });
  assert.equal(okReport.readinessStatus, 'READY');
  assert.equal(okReport.findings.length, 0);
});

test('PD-05: eliminates self-conflict on identical 1s..5s range while catching operator inversions (<= 5s vs >= 5s)', () => {
  const rangeSpec = baseSpec(['Retry backoff must be at least 1s and at most 5s.']);
  const sameRangeIssue = baseIssue('- Retry backoff must be at least 1s and at most 5s.');
  const sameReport = analyzeSpecDrift({ issueContext: sameRangeIssue, confluenceSpecs: rangeSpec });
  assert.equal(sameReport.findings.filter((f) => f.id === 'NUMERIC_THRESHOLD_MISMATCH').length, 0);
  assert.equal(sameReport.driftScore, 0);

  const wideIssue = baseIssue('- Retry backoff must be at least 1s and at most 30s.');
  const wideReport = analyzeSpecDrift({ issueContext: wideIssue, confluenceSpecs: rangeSpec });
  assert.equal(wideReport.findings.filter((f) => f.id === 'NUMERIC_THRESHOLD_MISMATCH').length, 1);

  const invSpec = baseSpec(['Retry timeout must be <= 5s.']);
  const invIssue = baseIssue('- Retry timeout must be >= 5s.');
  const invReport = analyzeSpecDrift({ issueContext: invIssue, confluenceSpecs: invSpec });
  assert.ok(invReport.findings.some((f) => f.id === 'NUMERIC_THRESHOLD_MISMATCH' && f.title.includes('direction conflict')));
});

test('PD-06: aligned Jira description no longer masks a contradicting Jira comment', () => {
  const spec = baseSpec(['Webhook status endpoints MUST remain strictly read-only without POST write handlers.']);
  const issue = baseIssue(
    '- Webhook status endpoints MUST remain strictly read-only without POST write handlers.',
    ['Actually enable a POST write handler on webhook status endpoints for live debugging.']
  );
  const report = analyzeSpecDrift({ issueContext: issue, confluenceSpecs: spec });
  assert.ok(report.findings.some((f) => f.id === 'POLARITY_CONTRADICTION' && f.title.includes('in comment')));
  assert.equal(report.readinessStatus, 'REVIEW_DRIFT');
});

test('PD-09: comment questions, status bullets, and retractions do not trigger false COMMENT_SCOPE_CREEP', () => {
  const spec = baseSpec(['Webhook retry timeout MUST stay <= 5s.']);
  const issue = baseIssue('- Webhook retry timeout <= 5000ms.', [
    'Should we also check staging delivery logs after deployment?',
    '- Deployed build 412 to EU staging cluster',
    'Never mind, resolved cleanly.',
  ]);
  const report = analyzeSpecDrift({ issueContext: issue, confluenceSpecs: spec });
  assert.equal(report.findings.filter((f) => f.id === 'COMMENT_SCOPE_CREEP').length, 0);
  assert.equal(report.readinessStatus, 'READY');
});

test('PD-11, BA-07 & Critical priority mapping: spec-newer lag, latest spec citation, NaN nowMs, SPEC_ACCESS_DENIED, Critical priority', () => {
  // SPEC_ACCESS_DENIED instead of UNLINKED_CONFLUENCE_SPEC
  const deniedReport = analyzeSpecDrift({
    issueContext: baseIssue('Implement spec.', [], '2026-12-18T00:00:00Z'),
    confluenceSpecs: [],
    inaccessibleSpecs: [{ id: '999999', status: 403 }],
    nowMs: Number.NaN,
  });
  assert.equal(deniedReport.findings[0].id, 'SPEC_ACCESS_DENIED');
  assert.ok(Number.isFinite(Date.parse(deniedReport.analyzedAtUtc)));

  // Bi-directional stale lag cites latestSpec (Spec 2) when spec updated >48h after ticket
  const olderSpec = baseSpec(['Webhook MUST enforce HTTPS only.'], '2026-12-01T00:00:00Z', '111');
  const newerSpec = baseSpec(['Webhook MUST enforce signed payloads.'], '2026-12-20T00:00:00Z', '222');
  const report = analyzeSpecDrift({
    issueContext: baseIssue('Basic story.', [], '2026-12-10T00:00:00Z'),
    confluenceSpecs: [...olderSpec, ...newerSpec],
    blockerGraph: {
      unresolvedBlockers: [{ key: 'BLK-1', summary: 'Critical blocker', status: 'To Do', priority: 'Critical', assignee: 'Alice', stalledDays: 1, stalled: false, depth: 1 }],
      stalledBlockers: [],
      cyclesDetected: [],
    },
  });
  const stale = report.findings.find((f) => f.id === 'STALE_SPEC_LAG');
  assert.ok(stale && stale.citation.includes('#222'));
  const blk = report.findings.find((f) => f.id === 'UNRESOLVED_BLOCKERS');
  assert.equal(blk.severity, 'CRITICAL');
});
