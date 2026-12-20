/**
 * Forge Custom UI resolver serving `jira:issuePanel` and `confluence:contentBylineItem`.
 * Uses isolated per-invocation read scopes so requests stay fast and tenant-safe.
 */

import ResolverPkg from '@forge/resolver';
import { traceBlockerGraph } from './core/blockerGraph.js';
import { analyzeSpecDrift } from './core/driftEngine.js';
import { compileSpecContracts, verifyPatchAgainstSpec } from './core/codeGuard.js';
import {
  createAtlassianClient,
  mapLimit,
  resolveConfluencePageId,
} from './core/atlassianClient.js';

const Resolver = ResolverPkg.default || ResolverPkg;
const INVOCATION_BUDGET_MS = 18000;

export function createUiResolver(deps = {}) {
  const resolver = new Resolver();
  const baseClient = deps.client || createAtlassianClient(deps);
  const getScopedClient = () => (typeof baseClient.withInvocationScope === 'function'
    ? baseClient.withInvocationScope()
    : baseClient);

  resolver.define('analyzeIssue', async (req) => {
    try {
      const client = getScopedClient();
      const issueKey = req?.payload?.issueKey || req?.context?.extension?.issue?.key;
      const rawPage = String(req?.payload?.confluencePageId || '').trim();
      const explicitPageId = rawPage ? resolveConfluencePageId(rawPage) : null;
      const issueCtx = await client.fetchIssueContext(issueKey);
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
      const compiledContracts = compileSpecContracts(specs);
      return {
        ok: true,
        mode: 'jira_issue',
        report,
        compiledContracts,
        blockerGraph: graph,
      };
    } catch (err) {
      return { ok: false, mode: 'jira_issue', error: err?.message || 'Failed to analyze Jira issue.' };
    }
  });

  resolver.define('analyzeConfluenceSpec', async (req) => {
    try {
      const client = getScopedClient();
      const pageId = req?.payload?.pageId || req?.context?.extension?.content?.id;
      const found = await client.findJiraIssuesReferencingPage(pageId);
      const { page, matchedIssues } = found;
      const deadlineMs = Date.now() + INVOCATION_BUDGET_MS;

      const { results: comparisons, partial } = await mapLimit(matchedIssues, 4, async (item) => {
        try {
          const graph = await traceBlockerGraph(item.issueContext.raw, client.fetchIssueRaw, { maxDepth: 1 });
          const report = analyzeSpecDrift({
            issueContext: item.issueContext,
            confluenceSpecs: [{ ...page, discoveryMode: item.linkMode }],
            blockerGraph: graph,
          });
          return {
            ...report,
            linkMode: item.linkMode,
          };
        } catch (itemErr) {
          return {
            issueKey: item.issueContext?.key || 'UNKNOWN',
            issueSummary: item.issueContext?.summary || '',
            issueStatus: item.issueContext?.status || 'Unknown',
            readinessStatus: 'REVIEW_DRIFT',
            driftScore: 0,
            findings: [],
            linkMode: item.linkMode,
            error: itemErr?.message || 'Failed to evaluate linked issue',
          };
        }
      }, deadlineMs);

      const compiledContracts = compileSpecContracts([page]);
      comparisons.sort((a, b) => b.driftScore - a.driftScore);
      return {
        ok: true,
        mode: 'confluence_spec',
        page: {
          id: page.id,
          title: page.title,
          url: page.url,
          versionNumber: page.versionNumber,
          updatedAt: page.updatedAt,
          clauseCount: page.clauses.length,
          compiledContractCount: compiledContracts.length,
        },
        compiledContractCount: compiledContracts.length,
        compiledContracts,
        matchedCount: comparisons.length,
        totalCandidates: found.totalCandidates ?? matchedIssues.length,
        truncated: Boolean(found.truncated),
        partial,
        issueComparisons: comparisons,
      };
    } catch (err) {
      return { ok: false, mode: 'confluence_spec', error: err?.message || 'Failed to analyze Confluence specification.' };
    }
  });

  resolver.define('verifyPatch', async (req) => {
    try {
      const client = getScopedClient();
      const issueKey = req?.payload?.issueKey || req?.context?.extension?.issue?.key;
      const rawPage = String(req?.payload?.confluencePageId || '').trim();
      const explicitPageId = rawPage ? resolveConfluencePageId(rawPage) : null;
      const codeSnippetOrDiff = String(req?.payload?.codeSnippetOrDiff || '');
      const issueCtx = await client.fetchIssueContext(issueKey);
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const verification = verifyPatchAgainstSpec({
        issueContext: issueCtx,
        confluenceSpecs: specs,
        inaccessibleSpecs: issueCtx.inaccessibleSpecs || [],
        blockerGraph: graph,
        codeSnippetOrDiff,
      });
      return {
        ok: true,
        mode: 'patch_gate',
        verification,
      };
    } catch (err) {
      return { ok: false, mode: 'patch_gate', error: err?.message || 'Failed to verify patch against specification.' };
    }
  });

  return resolver.getDefinitions();
}
