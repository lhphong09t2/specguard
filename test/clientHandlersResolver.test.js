import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionHandlers } from '../src/actions/handlers.js';
import { createUiResolver } from '../src/resolver.js';
import { createAtlassianClient, resolveConfluencePageId } from '../src/core/atlassianClient.js';

const routeTag = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), '');

test('BA-01, BA-02, BA-06, BA-07: per-invocation caching, 429 retry, /wiki normalization, HTTP 403 SPEC_ACCESS_DENIED, and bounded 90d fallback JQL', async () => {
  let confluenceFetchCount = 0;
  let searchJqlCount = 0;
  const seenJqls = [];

  const adfSpec = JSON.stringify({
    type: 'doc',
    content: [{
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Webhook retry timeout MUST NOT exceed 5s.' }] }] },
      ],
    }],
  });

  const mockForgeApi = {
    asUser: () => ({
      requestJira: async (routeObj) => {
        const url = String(routeObj);
        if (url.includes('/search/jql')) {
          searchJqlCount += 1;
          const m = url.match(/jql=([^&]+)/);
          if (m) seenJqls.push(decodeURIComponent(m[1]));
          if (url.includes('999111')) {
            return { ok: true, status: 200, json: async () => ({ issues: [] }) };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              issues: [
                {
                  key: 'PAY-1',
                  fields: {
                    summary: 'Payments Gateway A',
                    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep retry timeout <= 5000ms.' }] }] },
                    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
                    priority: { name: 'Medium' },
                    assignee: { displayName: 'Alice' },
                    updated: '2026-12-18T00:00:00Z',
                    project: { key: 'PAY' },
                    issuelinks: [],
                    subtasks: [],
                    comment: { comments: [] },
                  },
                },
                {
                  key: 'PAY-2',
                  fields: {
                    summary: 'Payments Gateway B',
                    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep retry timeout <= 5000ms.' }] }] },
                    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
                    priority: { name: 'Medium' },
                    assignee: { displayName: 'Bob' },
                    updated: '2026-12-18T00:00:00Z',
                    project: { key: 'PAY' },
                    issuelinks: [],
                    subtasks: [],
                    comment: { comments: [] },
                  },
                },
              ],
            }),
          };
        }
        if (url.includes('/remotelink')) {
          if (url.includes('/PAY-1/')) {
            return { ok: true, status: 200, json: async () => [{ object: { title: 'Spec', url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/555111/Spec' } }] };
          }
          if (url.includes('/PAY-2/')) {
            return { ok: true, status: 200, json: async () => [{ object: { title: 'Spec', url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/555111/Spec' } }] };
          }
          if (url.includes('/SEC-403/')) {
            return { ok: true, status: 200, json: async () => [{ object: { title: 'Private', url: 'https://demo.atlassian.net/wiki/spaces/SEC/pages/403403/Private' } }] };
          }
          return { ok: true, status: 200, json: async () => [{ object: { title: 'Linked', url: 'https://demo.atlassian.net/wiki/spaces/SEC/pages/999111/Spec' } }] };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            key: url.includes('SEC-403') ? 'SEC-403' : 'PAY-1',
            fields: {
              summary: 'Webhook task',
              description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Timeout <= 5000ms.' }] }] },
              status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              priority: { name: 'High' },
              assignee: { displayName: 'Alice' },
              updated: '2026-12-18T00:00:00Z',
              project: { key: 'PAY' },
              issuelinks: [],
              subtasks: [],
              comment: { comments: [] },
            },
          }),
        };
      },
      requestConfluence: async (routeObj) => {
        const url = String(routeObj);
        if (url.includes('403403')) {
          return { ok: false, status: 403, text: async () => 'Forbidden' };
        }
        if (url.includes('555111')) {
          confluenceFetchCount += 1;
          if (confluenceFetchCount === 1) {
            return { ok: false, status: 429, headers: { get: () => '0.01' }, text: async () => 'Rate limited' };
          }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: url.includes('999111') ? '999111' : '555111',
            title: 'Payments Gateway Spec',
            _links: { webui: '/wiki/spaces/ENG/pages/555111' },
            version: { number: 3, createdAt: '2026-12-18T00:00:00Z' },
            body: { atlas_doc_format: { value: adfSpec } },
          }),
        };
      },
    }),
  };

  const handlers = createActionHandlers({ forgeApi: mockForgeApi, route: routeTag });
  // 2 sprint issues referencing SAME page 555111 should fetch page 555111 only ONCE after 429 retry
  const sprint = await handlers.auditSprintReadiness({ projectKey: 'PAY', maxIssues: 2 });
  assert.equal(sprint.ok, true);
  assert.equal(sprint.scannedCount, 2);
  // 1 failed (429) + 1 succeeded = 2 total calls for BOTH issues combined!
  assert.equal(confluenceFetchCount, 2);

  // Linked 403 page produces SPEC_ACCESS_DENIED (not UNLINKED_CONFLUENCE_SPEC)
  const denied = await handlers.compareSpecDrift({ issueKey: 'SEC-403' });
  assert.equal(denied.ok, true);
  assert.ok(denied.findings.some((f) => f.id === 'SPEC_ACCESS_DENIED'));

  // /wiki/ prefix is normalized without double /wiki/wiki/
  const client = createAtlassianClient({ forgeApi: mockForgeApi, route: routeTag });
  const page = await client.fetchConfluencePage('555111');
  assert.equal(page.url, '/wiki/spaces/ENG/pages/555111');

  // Byline bounded fallback JQL uses `updated >= -90d ORDER BY updated DESC`
  const resolver = createUiResolver({ forgeApi: mockForgeApi, route: routeTag });
  const byline = await resolver({ call: { functionKey: 'analyzeConfluenceSpec', payload: { pageId: '999111' } }, context: {} });
  assert.equal(byline.ok, true);
  assert.ok(seenJqls.some((j) => j.includes('updated >= -90d ORDER BY updated DESC')));
  assert.ok(byline.matchedCount >= 1);
});

test('BA-08, BA-09, BA-10: unified payload unwrapping across ALL 5 handlers, URL coercion, whitespace pageId, and isolated per-issue errors', async () => {
  const mockForgeApi = {
    asUser: () => ({
      requestJira: async (routeObj) => {
        const url = String(routeObj);
        if (url.includes('/remotelink')) return { ok: true, status: 200, json: async () => [] };
        if (url.includes('BAD-1')) return { ok: false, status: 403, text: async () => 'Denied' };
        if (url.includes('/search/jql')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              issues: [
                {
                  key: 'OK-1',
                  fields: {
                    summary: 'Good Issue',
                    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Timeout <= 5s.' }] }] },
                    status: { name: 'To Do', statusCategory: { key: 'new' } },
                    priority: { name: 'Low' },
                    updated: '2026-12-18T00:00:00Z',
                    project: { key: 'OK' },
                    issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'BAD-1' } }],
                    subtasks: [],
                    comment: { comments: [] },
                  },
                },
              ],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            key: 'OK-1',
            fields: {
              summary: 'Good Issue',
              description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Timeout <= 5s.' }] }] },
              status: { name: 'To Do', statusCategory: { key: 'new' } },
              priority: { name: 'Low' },
              updated: '2026-12-18T00:00:00Z',
              project: { key: 'OK' },
              issuelinks: [],
              subtasks: [],
              comment: { comments: [] },
            },
          }),
        };
      },
      requestConfluence: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          id: '123456',
          title: 'Good Issue Spec',
          _links: { webui: '/spaces/OK/pages/123456' },
          version: { number: 1, createdAt: '2026-12-18T00:00:00Z' },
          body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Timeout <= 5s.' }] }] }) } },
        }),
      }),
    }),
  };

  const handlers = createActionHandlers({ forgeApi: mockForgeApi, route: routeTag });
  // Wrapped `{ payload: ... }` works on ALL 5 handlers + whitespace-only confluencePageId doesn't crash!
  const h1 = await handlers.inspectIssueContext({ payload: { issueKey: 'OK-1' } });
  const h2 = await handlers.traceBlockerChain({ payload: { issueKey: 'OK-1', maxDepth: 0 } });
  const h3 = await handlers.compareSpecDrift({ payload: { issueKey: 'OK-1', confluencePageId: '   ' } });
  const h4 = await handlers.auditSprintReadiness({ payload: { projectKey: 'OK', maxIssues: 0 } });
  const h5 = await handlers.verifyPatchAgainstSpec({
    payload: {
      issueKey: 'OK-1',
      confluencePageId: 'https://demo.atlassian.net/wiki/spaces/OK/pages/123456/Spec',
      codeSnippetOrDiff: '+const timeoutMs = 4000;',
    },
  });

  assert.equal(h1.ok, true);
  assert.equal(h2.ok, true);
  assert.equal(h2.maxDepth, 1);
  assert.equal(h3.ok, true);
  assert.equal(h4.ok, true);
  assert.equal(h4.scannedCount, 1);
  assert.equal(h5.ok, true);
  assert.equal(h5.shipVerdict, 'APPROVE_TO_SHIP');

  // resolveConfluencePageId helper handles edit-v2, spaces, ?pageId, and numeric IDs
  assert.equal(resolveConfluencePageId('https://x.atlassian.net/wiki/pages/edit-v2/887766?draftId=1'), '887766');
  assert.equal(resolveConfluencePageId('https://x.atlassian.net/wiki/viewpage.action?pageId=3342337'), '3342337');
  assert.equal(resolveConfluencePageId('  3342337  '), '3342337');
  assert.throws(() => resolveConfluencePageId('https://x.atlassian.net/wiki/not-a-page'));
});
