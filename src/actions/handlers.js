/**
 * Action & MCP handlers wired cleanly to manifest keys (`rovo:agent`, `rovo:mcp`, `rovo:skill`).
 * Strictly read-only, bounded, deterministic, per-invocation isolated, and sanitizes unexpected failures.
 */

import { traceBlockerGraph } from '../core/blockerGraph.js';
import { analyzeSpecDrift } from '../core/driftEngine.js';
import { verifyPatchAgainstSpec as verifyPatchAgainstSpecCore } from '../core/codeGuard.js';
import {
  createAtlassianClient,
  mapLimit,
  resolveConfluencePageId,
} from '../core/atlassianClient.js';

const INVOCATION_BUDGET_MS = 18000;

function unwrapPayload(rawPayload) {
  if (rawPayload?.payload && typeof rawPayload.payload === 'object') {
    return rawPayload.payload;
  }
  return rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
}

export function createActionHandlers(deps = {}) {
  const baseClient = deps.client || createAtlassianClient(deps);
  const getScopedClient = () => (typeof baseClient.withInvocationScope === 'function'
    ? baseClient.withInvocationScope()
    : baseClient);

  async function inspectIssueContext(rawPayload) {
    try {
      const payload = unwrapPayload(rawPayload);
      const client = getScopedClient();
      const ctx = await client.fetchIssueContext(payload.issueKey);
      return {
        ok: true,
        readOnly: true,
        issueKey: ctx.key,
        summary: ctx.summary,
        status: ctx.status,
        priority: ctx.priority,
        assignee: ctx.assignee,
        issueType: ctx.issueType,
        updatedAt: ctx.updatedAt,
        linkedConfluencePageIds: ctx.linkedConfluencePageIds,
        remoteLinks: ctx.remoteLinks,
        description: ctx.descriptionText.slice(0, 3000),
        commentCount: ctx.comments.length,
        totalComments: ctx.totalComments ?? ctx.comments.length,
        recentComments: ctx.comments.slice(-4).map((c) => ({
          author: c.author,
          updatedAt: c.updatedAt,
          text: c.text.slice(0, 500),
        })),
      };
    } catch (err) {
      return { ok: false, readOnly: true, error: err?.message || 'Unable to inspect Jira issue context.' };
    }
  }

  async function traceBlockerChain(rawPayload) {
    try {
      const payload = unwrapPayload(rawPayload);
      const client = getScopedClient();
      const rootCtx = await client.fetchIssueContext(payload.issueKey);
      const graph = await traceBlockerGraph(rootCtx.raw, client.fetchIssueRaw, {
        maxDepth: payload.maxDepth ?? 2,
      });
      return {
        ok: true,
        readOnly: true,
        rootKey: graph.rootKey,
        rootSummary: rootCtx.summary,
        rootStatus: rootCtx.status,
        ...graph,
      };
    } catch (err) {
      return { ok: false, readOnly: true, error: err?.message || 'Unable to trace blocker chain.' };
    }
  }

  async function compareSpecDrift(rawPayload) {
    try {
      const payload = unwrapPayload(rawPayload);
      const client = getScopedClient();
      const issueCtx = await client.fetchIssueContext(payload.issueKey);
      const rawPage = String(payload.confluencePageId || '').trim();
      const explicitPageId = rawPage ? resolveConfluencePageId(rawPage) : null;
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const report = analyzeSpecDrift({
        issueContext: issueCtx,
        confluenceSpecs: specs,
        inaccessibleSpecs: issueCtx.inaccessibleSpecs || [],
        blockerGraph: graph,
      });
      return {
        ok: true,
        readOnly: true,
        ...report,
      };
    } catch (err) {
      return { ok: false, readOnly: true, error: err?.message || 'Unable to compare Confluence spec vs Jira issue.' };
    }
  }

  async function auditSprintReadiness(rawPayload) {
    try {
      const payload = unwrapPayload(rawPayload);
      const client = getScopedClient();
      const rawMax = Number(payload.maxIssues);
      const maxIssues = Math.min(15, Math.max(1, payload.maxIssues !== undefined && payload.maxIssues !== null && Number.isFinite(rawMax) ? Math.trunc(rawMax) : 8));
      const issues = await client.searchProjectIssues(payload.projectKey, maxIssues);
      const deadlineMs = Date.now() + INVOCATION_BUDGET_MS;

      const { results: issueReports, partial } = await mapLimit(issues, 4, async (issueCtx) => {
        try {
          const [specs, graph] = await Promise.all([
            client.discoverSpecsForIssue(issueCtx, null),
            traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 1 }),
          ]);
          const analysis = analyzeSpecDrift({
            issueContext: issueCtx,
            confluenceSpecs: specs,
            inaccessibleSpecs: issueCtx.inaccessibleSpecs || [],
            blockerGraph: graph,
          });
          return {
            issueKey: analysis.issueKey,
            summary: analysis.issueSummary,
            status: analysis.issueStatus,
            readinessStatus: analysis.readinessStatus,
            driftScore: analysis.driftScore,
            specsCount: analysis.specsAnalyzed.length,
            unresolvedBlockers: analysis.blockerSummary?.unresolvedCount || 0,
            topFinding: analysis.findings[0] ? `${analysis.findings[0].severity}: ${analysis.findings[0].title}` : 'Aligned',
          };
        } catch (issueErr) {
          return {
            issueKey: issueCtx.key,
            summary: issueCtx.summary,
            status: issueCtx.status,
            readinessStatus: 'REVIEW_DRIFT',
            driftScore: 0,
            specsCount: 0,
            unresolvedBlockers: 0,
            topFinding: `ERROR: ${issueErr?.message || 'Issue scan failed'}`,
            error: issueErr?.message || 'Issue scan failed',
          };
        }
      }, deadlineMs);

      issueReports.sort((a, b) => b.driftScore - a.driftScore);
      const blockedCount = issueReports.filter((i) => i.readinessStatus === 'BLOCKED').length;
      const driftCount = issueReports.filter((i) => i.readinessStatus === 'REVIEW_DRIFT').length;
      const readyCount = issueReports.filter((i) => i.readinessStatus === 'READY').length;

      return {
        ok: true,
        readOnly: true,
        projectKey: String(payload.projectKey || '').trim().toUpperCase(),
        scannedCount: issueReports.length,
        partial,
        summaryCounts: {
          blocked: blockedCount,
          reviewDrift: driftCount,
          ready: readyCount,
        },
        overallProjectStatus: blockedCount > 0 ? 'BLOCKED' : (driftCount > 0 ? 'REVIEW_DRIFT' : 'READY'),
        issues: issueReports,
      };
    } catch (err) {
      return { ok: false, readOnly: true, error: err?.message || 'Unable to audit project sprint readiness.' };
    }
  }

  async function verifyPatchAgainstSpec(rawPayload) {
    try {
      const payload = unwrapPayload(rawPayload);
      const client = getScopedClient();
      const issueCtx = await client.fetchIssueContext(payload.issueKey);
      const rawPage = String(payload.confluencePageId || '').trim();
      const explicitPageId = rawPage ? resolveConfluencePageId(rawPage) : null;
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const gate = verifyPatchAgainstSpecCore({
        issueContext: issueCtx,
        confluenceSpecs: specs,
        inaccessibleSpecs: issueCtx.inaccessibleSpecs || [],
        blockerGraph: graph,
        codeSnippetOrDiff: payload.codeSnippetOrDiff,
      });
      return {
        ok: true,
        ...gate,
      };
    } catch (err) {
      return {
        ok: false,
        readOnly: true,
        error: err?.message || 'Unable to verify patch against specification.',
      };
    }
  }

  return {
    inspectIssueContext,
    traceBlockerChain,
    compareSpecDrift,
    auditSprintReadiness,
    verifyPatchAgainstSpec,
  };
}
