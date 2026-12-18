/**
 * Forge Custom UI resolver serving `jira:issuePanel` and `confluence:contentBylineItem`.
 */

import ResolverPkg from '@forge/resolver';
import { traceBlockerGraph } from './core/blockerGraph.js';
import { analyzeSpecDrift } from './core/driftEngine.js';
import { compileSpecContracts, verifyPatchAgainstSpec } from './core/codeGuard.js';
import { createAtlassianClient, validatePageId } from './core/atlassianClient.js';

const Resolver = ResolverPkg.default || ResolverPkg;

export function createUiResolver(deps = {}) {
  const resolver = new Resolver();
  const client = deps.client || createAtlassianClient(deps);

  resolver.define('analyzeIssue', async (req) => {
    try {
      const issueKey = req?.payload?.issueKey || req?.context?.extension?.issue?.key;
      const explicitPageId = req?.payload?.confluencePageId ? validatePageId(req.payload.confluencePageId) : null;
      const issueCtx = await client.fetchIssueContext(issueKey);
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const report = analyzeSpecDrift({
        issueContext: issueCtx,
        confluenceSpecs: specs,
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
      const pageId = req?.payload?.pageId || req?.context?.extension?.content?.id;
      const { page, matchedIssues } = await client.findJiraIssuesReferencingPage(pageId);
      const issueComparisons = [];

      for (const item of matchedIssues) {
        const graph = await traceBlockerGraph(item.issueContext.raw, client.fetchIssueRaw, { maxDepth: 1 });
        const report = analyzeSpecDrift({
          issueContext: item.issueContext,
          confluenceSpecs: [{ ...page, discoveryMode: item.linkMode }],
          blockerGraph: graph,
        });
        issueComparisons.push({
          ...report,
          linkMode: item.linkMode,
        });
      }

      const compiledContracts = compileSpecContracts([page]);
      issueComparisons.sort((a, b) => b.driftScore - a.driftScore);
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
        matchedCount: issueComparisons.length,
        issueComparisons,
      };
    } catch (err) {
      return { ok: false, mode: 'confluence_spec', error: err?.message || 'Failed to analyze Confluence specification.' };
    }
  });

  resolver.define('verifyPatch', async (req) => {
    try {
      const issueKey = req?.payload?.issueKey || req?.context?.extension?.issue?.key;
      const explicitPageId = req?.payload?.confluencePageId ? validatePageId(req.payload.confluencePageId) : null;
      const codeSnippetOrDiff = String(req?.payload?.codeSnippetOrDiff || '');
      const issueCtx = await client.fetchIssueContext(issueKey);
      const [specs, graph] = await Promise.all([
        client.discoverSpecsForIssue(issueCtx, explicitPageId),
        traceBlockerGraph(issueCtx.raw, client.fetchIssueRaw, { maxDepth: 2 }),
      ]);
      const verification = verifyPatchAgainstSpec({
        issueContext: issueCtx,
        confluenceSpecs: specs,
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
