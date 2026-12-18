/**
 * Action & MCP handlers wired cleanly to manifest keys (`rovo:agent`, `rovo:mcp`, `rovo:skill`).
 * Strictly read-only, bounded, deterministic, and sanitizes unexpected failures.
 */

import { traceBlockerGraph } from '../core/blockerGraph.js';
import { analyzeSpecDrift } from '../core/driftEngine.js';
import { verifyPatchAgainstSpec as verifyPatchAgainstSpecCore } from '../core/codeGuard.js';
import { createAtlassianClient, validatePageId } from '../core/atlassianClient.js';

export function createActionHandlers(deps = {}) {
  const client = deps.client || createAtlassianClient(deps);

  async function inspectIssueContext(payload) {
    try {
      const ctx = await client.fetchIssueContext(payload?.issueKey);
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

  async function traceBlockerChain(payload) {
    try {
      const rootCtx = await client.fetchIssueContext(payload?.issueKey);
      const graph = await traceBlockerGraph(rootCtx.raw, client.fetchIssueRaw, {
        maxDepth: payload?.maxDepth ?? 2,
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

  async function compareSpecDrift(payload) {
    try {
      const issueCtx = await client.fetchIssueContext(payload?.issueKey);
      const explicitPageId = payload?.confluencePageId ? validatePageId(payload.confluencePageId) : null;
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const report = analyzeSpecDrift({
        issueContext: issueCtx,
        confluenceSpecs: specs,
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

  async function auditSprintReadiness(payload) {
    try {
      const maxIssues = Math.min(15, Math.max(1, Number.parseInt(payload?.maxIssues ?? 8, 10) || 8));
      const issues = await client.searchProjectIssues(payload?.projectKey, maxIssues);
      const issueReports = [];

      for (const issueCtx of issues) {
        const specs = await client.discoverSpecsForIssue(issueCtx, null);
        const graph = await traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 1 });
        const analysis = analyzeSpecDrift({
          issueContext: issueCtx,
          confluenceSpecs: specs,
          blockerGraph: graph,
        });
        issueReports.push({
          issueKey: analysis.issueKey,
          summary: analysis.issueSummary,
          status: analysis.issueStatus,
          readinessStatus: analysis.readinessStatus,
          driftScore: analysis.driftScore,
          specsCount: analysis.specsAnalyzed.length,
          unresolvedBlockers: analysis.blockerSummary?.unresolvedCount || 0,
          topFinding: analysis.findings[0] ? `${analysis.findings[0].severity}: ${analysis.findings[0].title}` : 'Aligned',
        });
      }

      issueReports.sort((a, b) => b.driftScore - a.driftScore);
      const blockedCount = issueReports.filter((i) => i.readinessStatus === 'BLOCKED').length;
      const driftCount = issueReports.filter((i) => i.readinessStatus === 'REVIEW_DRIFT').length;
      const readyCount = issueReports.filter((i) => i.readinessStatus === 'READY').length;

      return {
        ok: true,
        readOnly: true,
        projectKey: String(payload?.projectKey || '').trim().toUpperCase(),
        scannedCount: issueReports.length,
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
      const payload = rawPayload?.payload && typeof rawPayload.payload === 'object'
        ? rawPayload.payload
        : (rawPayload || {});
      const issueCtx = await client.fetchIssueContext(payload?.issueKey);
      const explicitPageId = payload?.confluencePageId ? validatePageId(payload.confluencePageId) : null;
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const gate = verifyPatchAgainstSpecCore({
        issueContext: issueCtx,
        confluenceSpecs: specs,
        blockerGraph: graph,
        codeSnippetOrDiff: payload?.codeSnippetOrDiff,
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
