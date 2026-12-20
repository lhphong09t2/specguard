import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  extractConfluencePageIdsFromUrls,
  extractNumericClaims,
  parseAdfDocument,
  parseStorageXhtml,
} from '../src/core/parsers.js';
import { traceBlockerGraph } from '../src/core/blockerGraph.js';
import { analyzeSpecDrift } from '../src/core/driftEngine.js';
import {
  compileSpecContracts,
  evaluateStaticConstant,
  parsePatchAddedLines,
  verifyPatchAgainstSpec,
} from '../src/core/codeGuard.js';
import { createActionHandlers } from '../src/actions/handlers.js';
import { createUiResolver } from '../src/resolver.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('parseAdfDocument and extractConfluencePageIdsFromUrls extract nested clauses and Confluence cards safely', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance Criteria' }] },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Webhook status endpoints MUST remain strictly read-only.' }] },
            ],
          },
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Spec link: ' },
                  { type: 'inlineCard', attrs: { url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/1234567/Payments+Spec' } },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const parsed = parseAdfDocument(adf);
  assert.ok(parsed.text.includes('## Acceptance Criteria'));
  assert.equal(parsed.clauses.length, 2);
  assert.equal(parsed.clauses[0].section, 'Acceptance Criteria');
  const ids = extractConfluencePageIdsFromUrls(parsed.links);
  assert.deepEqual(ids, ['1234567']);
});

test('parseStorageXhtml decodes entities, preserves structure, and strips unsafe scripts', () => {
  const xhtml = `
    <h2>Security &amp; Limits</h2>
    <script>alert("xss")</script>
    <ul>
      <li>Retry timeout MUST NOT exceed 5s across downstream gateways.</li>
      <li>Request payload MUST stay &lt;= 256 KB.</li>
    </ul>
  `;
  const parsed = parseStorageXhtml(xhtml);
  assert.ok(!parsed.text.includes('alert("xss")'));
  assert.equal(parsed.clauses.length, 2);
  assert.equal(parsed.clauses[0].section, 'Security & Limits');
  assert.ok(parsed.clauses[1].text.includes('<= 256 KB'));
});

test('extractNumericClaims normalizes time and size units cleanly', () => {
  const fiveSec = extractNumericClaims('Retry timeout MUST NOT exceed 5s.')[0];
  const fiveThousandMs = extractNumericClaims('Latency cap is 5000ms.')[0];
  const thirtySec = extractNumericClaims('Set retry timeout to 30s.')[0];
  const kbClaim = extractNumericClaims('Payload limit <= 256 KB.')[0];
  const mbClaim = extractNumericClaims('Allow payload up to 1 MB.')[0];

  assert.equal(fiveSec.unitGroup, 'time');
  assert.equal(fiveSec.normalizedValue, 5000);
  assert.equal(fiveThousandMs.normalizedValue, 5000);
  assert.equal(thirtySec.normalizedValue, 30000);
  assert.equal(kbClaim.unitGroup, 'size');
  assert.equal(kbClaim.normalizedValue, 256);
  assert.equal(mbClaim.normalizedValue, 1024);
});

test('analyzeSpecDrift detects polarity contradiction, numeric mismatch (no false positive on 5s==5000ms), missing rules, and comment scope creep', () => {
  const nowMs = Date.parse('2026-12-18T02:00:00Z');
  const issueContext = {
    key: 'CORE-42',
    summary: 'Implement Payments Webhook Gateway v2',
    status: 'In Progress',
    updatedAt: '2026-12-18T01:00:00Z',
    clauses: [
      { section: 'Overview', kind: 'list_item', text: 'Webhook status endpoints keep timeout <= 5000ms.' },
      { section: 'Overview', kind: 'list_item', text: 'Inbound payload cap <= 256 KB.' },
    ],
    comments: [
      {
        id: '1001',
        author: 'Alex Dev',
        updatedAt: '2026-12-18T00:30:00Z',
        clauses: [
          { section: 'Comment', kind: 'paragraph', text: 'Let us bump webhook retry timeout to 30s and enable a POST write route on the status endpoint.' },
          { section: 'Comment', kind: 'paragraph', text: 'Also add mandatory weekly CSV email digest export for finance ops.' },
        ],
      },
    ],
  };

  const confluenceSpecs = [
    {
      id: '998877',
      title: 'Payments Webhook Gateway v2 Spec',
      url: '/wiki/spaces/CORE/pages/998877',
      versionNumber: 4,
      updatedAt: '2026-12-10T10:00:00Z',
      discoveryMode: 'LINKED',
      clauses: [
        { section: 'Security Guardrails', kind: 'list_item', text: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.' },
        { section: 'Latency Budget', kind: 'list_item', text: 'Webhook retry timeout MUST NOT exceed 5s.' },
        { section: 'Payload Caps', kind: 'list_item', text: 'Payload limit MUST stay <= 256 KB.' },
        { section: 'Auth Guard', kind: 'list_item', text: 'Handlers MUST validate HMAC-SHA256 signatures before parsing payloads.' },
      ],
    },
  ];

  const report = analyzeSpecDrift({ issueContext, confluenceSpecs, blockerGraph: null, nowMs });
  const ids = report.findings.map((f) => f.id);

  assert.ok(ids.includes('POLARITY_CONTRADICTION'), `Expected polarity contradiction in ${ids}`);
  assert.ok(ids.includes('NUMERIC_THRESHOLD_MISMATCH'), `Expected 5s vs 30s numeric mismatch in ${ids}`);
  assert.ok(ids.includes('MISSING_REQUIREMENT'), `Expected missing HMAC-SHA256 requirement in ${ids}`);
  assert.ok(ids.includes('COMMENT_SCOPE_CREEP'), `Expected weekly CSV email comment creep in ${ids}`);
  assert.ok(ids.includes('STALE_SPEC_LAG'));
  assert.ok(report.driftScore >= 60);
  assert.equal(report.readinessStatus, 'BLOCKED');

  // Verify 256 KB vs 256 KB had no false positive mismatch
  const sizeMismatch = report.findings.filter((f) => f.id === 'NUMERIC_THRESHOLD_MISMATCH' && f.title.includes('256'));
  assert.equal(sizeMismatch.length, 0);
});

test('traceBlockerGraph prevents infinite loops on cycles and identifies root + stalled blockers', async () => {
  const nowMs = Date.parse('2026-12-18T00:00:00Z');
  const db = {
    'CORE-10': {
      key: 'CORE-10',
      fields: {
        summary: 'Ship Gateway',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: { displayName: 'Phong' },
        updated: '2026-12-17T12:00:00Z',
        subtasks: [{ key: 'CORE-11', fields: { summary: 'Done subtask', status: { name: 'Done', statusCategory: { key: 'done' } } } }],
        issuelinks: [
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'CORE-20', fields: { summary: 'Wait A' } } },
          { type: { outward: 'blocks' }, outwardIssue: { key: 'CORE-99', fields: { summary: 'Release Train', status: { name: 'To Do', statusCategory: { key: 'new' } } } } },
        ],
      },
    },
    'CORE-20': {
      key: 'CORE-20',
      fields: {
        summary: 'Provision KMS Policy',
        status: { name: 'To Do', statusCategory: { key: 'new' } },
        priority: { name: 'Highest' },
        assignee: null,
        updated: '2026-12-01T12:00:00Z',
        issuelinks: [
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'CORE-30', fields: { summary: 'Wait B' } } },
        ],
      },
    },
    'CORE-30': {
      key: 'CORE-30',
      fields: {
        summary: 'Cycle back edge',
        status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'Medium' },
        assignee: { displayName: 'Sec Ops' },
        updated: '2026-12-16T00:00:00Z',
        issuelinks: [
          { type: { inward: 'is blocked by' }, inwardIssue: { key: 'CORE-10', fields: { summary: 'Cycle' } } },
        ],
      },
    },
  };

  const graph = await traceBlockerGraph(db['CORE-10'], async (k) => db[k], { maxDepth: 3, nowMs });
  assert.equal(graph.cyclesDetected.length, 1);
  assert.deepEqual(graph.cyclesDetected[0], ['CORE-10', 'CORE-20', 'CORE-30', 'CORE-10']);
  assert.equal(graph.unresolvedBlockers.length, 2);
  assert.ok(graph.stalledBlockers.some((b) => b.key === 'CORE-20' && b.stalledDays >= 16));
  assert.equal(graph.downstreamBlocked[0].key, 'CORE-99');
});

test('createActionHandlers and createUiResolver enforce read-only validation and mock API parity', async () => {
  const seenCalls = [];
  const mockForgeApi = {
    asUser: () => ({
      requestJira: async (routeObj, opts) => {
        const url = String(routeObj);
        seenCalls.push({ product: 'jira', url, method: opts?.method || 'GET' });
        if (url.includes('/remotelink')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ object: { title: 'Spec', url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/555666/Spec' } }],
          };
        }
        if (url.includes('/search/jql')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              issues: [
                {
                  key: 'SEC-7',
                  fields: {
                    summary: 'Spec aligned feature',
                    description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Must validate HMAC tokens <= 10s.' }] }] },
                    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
                    priority: { name: 'Medium' },
                    assignee: { displayName: 'Phong' },
                    updated: '2026-12-18T00:00:00Z',
                    project: { key: 'SEC' },
                    issuelinks: [],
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
            key: 'SEC-7',
            fields: {
              summary: 'Spec aligned feature',
              description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Must validate HMAC tokens <= 10s.' }] }] },
              status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              priority: { name: 'Medium' },
              assignee: { displayName: 'Phong' },
              updated: '2026-12-18T00:00:00Z',
              project: { key: 'SEC' },
              issuelinks: [],
              subtasks: [],
              comment: { comments: [] },
            },
          }),
        };
      },
      requestConfluence: async (routeObj, opts) => {
        const url = String(routeObj);
        seenCalls.push({ product: 'confluence', url, method: opts?.method || 'GET' });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: '555666',
            title: 'Spec Doc',
            _links: { webui: '/spaces/ENG/pages/555666' },
            version: { number: 2, createdAt: '2026-12-17T00:00:00Z' },
            body: {
              atlas_doc_format: {
                value: JSON.stringify({
                  type: 'doc',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Handlers MUST validate HMAC tokens within 10s.' }] }],
                }),
              },
            },
          }),
        };
      },
    }),
  };

  const routeTag = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), '');
  const handlers = createActionHandlers({ forgeApi: mockForgeApi, route: routeTag });

  const badInput = await handlers.compareSpecDrift({ issueKey: '../../admin' });
  assert.equal(badInput.ok, false);

  const driftRes = await handlers.compareSpecDrift({ issueKey: 'SEC-7' });
  assert.equal(driftRes.ok, true);
  assert.equal(driftRes.readOnly, true);
  assert.equal(driftRes.readinessStatus, 'READY');
  assert.equal(driftRes.driftScore, 0);

  const auditRes = await handlers.auditSprintReadiness({ projectKey: 'SEC', maxIssues: 5 });
  assert.equal(auditRes.ok, true);
  assert.equal(auditRes.scannedCount, 1);
  assert.equal(auditRes.overallProjectStatus, 'READY');

  // Verify every call strictly used GET
  assert.ok(seenCalls.length >= 4);
  assert.ok(seenCalls.every((c) => c.method === 'GET'));

  const resolverHandler = createUiResolver({ forgeApi: mockForgeApi, route: routeTag });
  assert.equal(typeof resolverHandler, 'function');
  const uiIssueRes = await resolverHandler({
    call: { functionKey: 'analyzeIssue', payload: { issueKey: 'SEC-7' } },
    context: {},
  });
  assert.equal(uiIssueRes.ok, true);
  assert.equal(uiIssueRes.mode, 'jira_issue');
  assert.equal(uiIssueRes.report.issueKey, 'SEC-7');

  const uiConfRes = await resolverHandler({
    call: { functionKey: 'analyzeConfluenceSpec', payload: { pageId: '555666' } },
    context: {},
  });
  assert.equal(uiConfRes.ok, true);
  assert.equal(uiConfRes.mode, 'confluence_spec');
  assert.equal(uiConfRes.page.id, '555666');
});

test('static security & CSP invariants hold across manifest, UI bundle, and backend source', () => {
  const manifest = fs.readFileSync(path.join(ROOT, 'manifest.yml'), 'utf8');
  assert.ok(manifest.includes('enabled: false'));
  assert.ok(!manifest.includes('write:'));
  assert.ok(!manifest.includes('external:'));

  const appJs = fs.readFileSync(path.join(ROOT, 'dist', 'ui', 'app.js'), 'utf8');
  assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg\b)/i.test(appJs), 'Zero external URLs allowed in dist/ui/app.js');
  assert.ok(!/\bFunction\s*\(/.test(appJs), 'Zero Function constructor allowed in dist/ui/app.js');

  const mainUi = fs.readFileSync(path.join(ROOT, 'ui', 'main.js'), 'utf8');
  assert.ok(!mainUi.includes('innerHTML'), 'Never use innerHTML in UI renderer');
  assert.ok(!mainUi.includes('eval('), 'Never use eval in UI renderer');

  const lic = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
  assert.ok(!/revclamp/i.test(lic), 'LICENSE must belong solely to SpecGuard author');

  const leakRe = /\$HOME|\/home\/|one-atlas-q5m5v|o2splatform|RevClamp/i;
  for (const rel of ['package.json', 'LICENSE', 'README.md', 'SKILL.md', 'skills/specguard-mcp/SKILL.md', 'manifest.yml']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!leakRe.test(content), `Source file ${rel} must be free of host paths, personal test sites, and unrelated brand names`);
  }
});

test('parsePatchAddedLines and evaluateStaticConstant track diff line numbers and safe arithmetic', () => {
  const diff = [
    'diff --git a/src/routes/status.js b/src/routes/status.js',
    '--- a/src/routes/status.js',
    '+++ b/src/routes/status.js',
    '@@ -10,3 +10,5 @@',
    '-const OLD_TIMEOUT = 5000;',
    '+const BASE_MS = 1000;',
    '+const WEBHOOK_RETRY_TIMEOUT_MS = 30 * BASE_MS;',
    ' return ok;',
    '+const MAX_BYTES = 2 * 1024 * 1024;',
  ].join('\n');

  const added = parsePatchAddedLines(diff);
  assert.equal(added.length, 3);
  assert.deepEqual(added[0], { file: 'src/routes/status.js', line: 10, text: 'const BASE_MS = 1000;' });
  assert.deepEqual(added[1], { file: 'src/routes/status.js', line: 11, text: 'const WEBHOOK_RETRY_TIMEOUT_MS = 30 * BASE_MS;' });
  assert.deepEqual(added[2], { file: 'src/routes/status.js', line: 13, text: 'const MAX_BYTES = 2 * 1024 * 1024;' });

  assert.equal(evaluateStaticConstant('30_000')?.value, 30000);
  assert.equal(evaluateStaticConstant('(10 + 20) * BASE_MS', { BASE_MS: 1000 })?.value, 30000);
  assert.equal(evaluateStaticConstant('256 * 1024')?.value, 262144);
  assert.deepEqual(evaluateStaticConstant("'2mb'"), { value: 2, explicitUnit: 'mb' });
  assert.equal(evaluateStaticConstant('process.exit(1)'), null);
});

test('compileSpecContracts compiles Confluence clauses into deterministic executable rules', () => {
  const specs = [
    {
      id: '3342337',
      title: 'Payments Webhook Gateway v2 Spec',
      url: '/wiki/spaces/ENG/pages/3342337',
      clauses: [
        { section: 'Security', kind: 'list_item', text: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.' },
        { section: 'SLOs', kind: 'list_item', text: 'Webhook retry timeout MUST NOT exceed 5s across downstream gateways.' },
        { section: 'Limits', kind: 'list_item', text: 'Inbound payload limit MUST stay <= 256 KB.' },
        { section: 'Crypto', kind: 'list_item', text: 'Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.' },
      ],
    },
  ];

  const contracts = compileSpecContracts(specs);
  assert.equal(contracts.length, 4);
  assert.ok(contracts.some((c) => c.ruleType === 'NO_MUTATION' && c.severity === 'CRITICAL'));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_CEILING' && c.domainKind === 'TIMEOUT_MS' && c.thresholdCanonical === 5000));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_CEILING' && c.domainKind === 'PAYLOAD_BYTES' && c.thresholdCanonical === 262144));
  assert.ok(contracts.some((c) => c.ruleType === 'REQUIRED_CRYPTO_VERIFY' && c.requireBeforeParse === true));
  assert.ok(contracts.every((c) => !c.summary.includes('<= <=')));
});

test('verifyPatchAgainstSpec blocks unsafe diffs with exact file:line evidence and approves compliant patches', () => {
  const issueContext = {
    key: 'MOBL-59',
    summary: 'Implement Payments Webhook Gateway v2',
    status: 'In Progress',
    descriptionText: 'Keep retry timeout <= 5000ms and inbound payload <= 256 KB.',
    clauses: [
      { section: 'Description', kind: 'list_item', text: 'Webhook status endpoints keep retry timeout <= 5000ms.' },
      { section: 'Description', kind: 'list_item', text: 'Inbound payload limit stays <= 256 KB.' },
    ],
    comments: [],
    linkedConfluencePageIds: ['3342337'],
  };
  const confluenceSpecs = [
    {
      id: '3342337',
      title: 'Payments Webhook Gateway v2 Spec',
      url: '/wiki/spaces/ENG/pages/3342337',
      versionNumber: 1,
      updatedAt: '2026-12-18T00:00:00Z',
      clauses: [
        { section: 'Security', kind: 'list_item', text: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.' },
        { section: 'SLOs', kind: 'list_item', text: 'Webhook retry timeout MUST NOT exceed 5s across downstream gateways.' },
        { section: 'Limits', kind: 'list_item', text: 'Inbound payload limit MUST stay <= 256 KB.' },
        { section: 'Crypto', kind: 'list_item', text: 'Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.' },
      ],
    },
  ];

  const badDiff = [
    'diff --git a/src/routes/status.js b/src/routes/status.js',
    '--- a/src/routes/status.js',
    '+++ b/src/routes/status.js',
    '@@ -10,4 +10,10 @@',
    '+const WEBHOOK_RETRY_TIMEOUT_MS = 30 * 1000;',
    "+const MAX_PAYLOAD_LIMIT = '2mb';",
    "+router.post('/webhook/status', async (req, res) => {",
    '+  const body = JSON.parse(req.rawBody);',
    '+  return res.json({ ok: true, bytes: body?.length });',
    '+});',
  ].join('\n');

  const blocked = verifyPatchAgainstSpec({ issueContext, confluenceSpecs, codeSnippetOrDiff: badDiff });
  assert.equal(blocked.shipVerdict, 'BLOCK_DO_NOT_SHIP');
  assert.equal(blocked.codeComplianceScore, 0);
  assert.equal(blocked.codeViolations.length, 4);
  assert.ok(blocked.codeViolations.some((v) => v.ruleType === 'NO_MUTATION' && v.diffFile === 'src/routes/status.js' && v.diffLine === 12));
  assert.ok(blocked.codeViolations.some((v) => v.ruleType === 'NUMERIC_CEILING' && v.diffLine === 10));
  assert.ok(blocked.codeViolations.some((v) => v.ruleType === 'NUMERIC_CEILING' && v.diffLine === 11));
  assert.ok(blocked.codeViolations.some((v) => v.ruleType === 'REQUIRED_CRYPTO_VERIFY' && v.diffLine === 13));
  assert.ok(blocked.codeViolations.every((v) => !v.title.includes('<= <=')));

  // Verify out-of-order JSON.parse before verifyHmacSha256 is caught
  const wrongOrderSnippet = [
    '// file: src/webhook.js',
    "router.get('/webhook/status', (req, res) => {",
    '  const parsed = JSON.parse(req.rawBody);',
    "  if (!verifyHmacSha256(req.rawBody, req.headers['x-sig'])) return res.status(401);",
    '  return res.json(parsed);',
    '});',
  ].join('\n');
  const orderBlocked = verifyPatchAgainstSpec({ issueContext, confluenceSpecs, codeSnippetOrDiff: wrongOrderSnippet });
  assert.equal(orderBlocked.shipVerdict, 'BLOCK_DO_NOT_SHIP');
  assert.ok(orderBlocked.codeViolations.some((v) => v.title.includes('Before HMAC') && v.diffLine === 3));

  // Verify compliant diff passes 100/100
  const goodDiff = [
    'diff --git a/src/routes/status.js b/src/routes/status.js',
    '--- a/src/routes/status.js',
    '+++ b/src/routes/status.js',
    '@@ -10,4 +10,11 @@',
    '+const WEBHOOK_RETRY_TIMEOUT_MS = 5000;',
    '+const MAX_PAYLOAD_BYTES = 256 * 1024;',
    "+router.get('/webhook/status', async (req, res) => {",
    "+  if (!verifyHmacSha256(req.rawBody, req.headers['x-hub-signature-256'])) {",
    "+    return res.status(401).json({ error: 'invalid signature' });",
    '+  }',
    '+  const body = JSON.parse(req.rawBody);',
    "+  return res.json({ status: 'ok', id: body?.id });",
    '+});',
  ].join('\n');
  const approved = verifyPatchAgainstSpec({ issueContext, confluenceSpecs, codeSnippetOrDiff: goodDiff });
  assert.equal(approved.shipVerdict, 'APPROVE_TO_SHIP');
  assert.equal(approved.codeComplianceScore, 100);
  assert.equal(approved.codeViolations.length, 0);
  assert.equal(approved.passedContracts.length, 4);
});

test('MCP verifyPatchAgainstSpec handler and UI verifyPatch resolver work read-only with contract metadata', async () => {
  const seenMethods = [];
  const adfSpec = {
    type: 'doc',
    content: [
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.' }] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Webhook retry timeout MUST NOT exceed 5s across downstream gateways.' }] }] },
        ],
      },
    ],
  };

  const mockForgeApi = {
    asUser: () => ({
      requestJira: async (routeObj, opts) => {
        const url = String(routeObj);
        seenMethods.push(opts?.method || 'GET');
        if (url.includes('/remotelink')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ object: { title: 'Spec', url: 'https://demo.atlassian.net/wiki/spaces/ENG/pages/777888/Spec' } }],
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            key: 'SEC-9',
            fields: {
              summary: 'Payments Webhook Gateway',
              description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Retry timeout <= 5000ms.' }] }] },
              status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
              priority: { name: 'High' },
              assignee: { displayName: 'Phong' },
              updated: '2026-12-18T00:00:00Z',
              project: { key: 'SEC' },
              issuelinks: [],
              subtasks: [],
              comment: { comments: [] },
            },
          }),
        };
      },
      requestConfluence: async (routeObj, opts) => {
        seenMethods.push(opts?.method || 'GET');
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: '777888',
            title: 'Webhook Spec v4',
            _links: { webui: '/spaces/ENG/pages/777888' },
            version: { number: 3, createdAt: '2026-12-18T00:00:00Z' },
            body: { atlas_doc_format: { value: JSON.stringify(adfSpec) } },
          }),
        };
      },
    }),
  };

  const routeTag = (strings, ...vals) => strings.reduce((acc, s, i) => acc + s + (vals[i] ?? ''), '');
  const handlers = createActionHandlers({ forgeApi: mockForgeApi, route: routeTag });
  const mcpRes = await handlers.verifyPatchAgainstSpec({
    issueKey: 'SEC-9',
    codeSnippetOrDiff: "+const retryTimeoutMs = 30_000;\n+router.post('/webhook/status', () => {});",
  });
  assert.equal(mcpRes.ok, true);
  assert.equal(mcpRes.readOnly, true);
  assert.equal(mcpRes.shipVerdict, 'BLOCK_DO_NOT_SHIP');
  assert.equal(mcpRes.codeViolations.length, 2);

  const resolverHandler = createUiResolver({ forgeApi: mockForgeApi, route: routeTag });
  const uiRes = await resolverHandler({
    call: {
      functionKey: 'verifyPatch',
      payload: { issueKey: 'SEC-9', codeSnippetOrDiff: '+const retryTimeoutMs = 4000;\n+router.get("/webhook/status", () => {});' },
    },
    context: {},
  });
  assert.equal(uiRes.ok, true);
  assert.equal(uiRes.mode, 'patch_gate');
  assert.equal(uiRes.verification.shipVerdict, 'APPROVE_TO_SHIP');
  assert.equal(uiRes.verification.codeComplianceScore, 100);
  assert.ok(seenMethods.length >= 4 && seenMethods.every((m) => m === 'GET'));
});

test('NUMERIC_FLOOR copy, prototype-safe constant env, and MCP blocker honesty work accurately', () => {
  const issueContext = {
    key: 'SEC-12',
    summary: 'Enforce minimum retry backoff',
    status: 'In Progress',
    descriptionText: 'Retry backoff MUST be at least 2s.',
    clauses: [{ section: 'Description', kind: 'list_item', text: 'Retry backoff MUST be at least 2s.' }],
    comments: [],
    linkedConfluencePageIds: ['888999'],
  };
  const confluenceSpecs = [
    {
      id: '888999',
      title: 'Backoff Spec',
      url: '/wiki/spaces/ENG/pages/888999',
      versionNumber: 1,
      updatedAt: '2026-12-18T00:00:00Z',
      clauses: [{ section: 'Resilience', kind: 'list_item', text: 'Retry backoff MUST be at least 2s.' }],
    },
  ];

  // Prototype-safety check
  assert.equal(evaluateStaticConstant('toString'), null);
  assert.equal(evaluateStaticConstant('constructor'), null);

  const badFloor = verifyPatchAgainstSpec({
    issueContext,
    confluenceSpecs,
    codeSnippetOrDiff: '+const __proto__ = 999;\n+const retryBackoffMs = 500;\n+const exploit = toString;',
  });
  assert.equal(badFloor.shipVerdict, 'BLOCK_DO_NOT_SHIP');
  assert.equal(badFloor.codeViolations.length, 1);
  assert.equal(badFloor.codeViolations[0].ruleType, 'NUMERIC_FLOOR');
  assert.ok(badFloor.codeViolations[0].title.includes('Floor Breach (Expected >= 2s)'));
  assert.ok(badFloor.codeViolations[0].mismatchDetail.includes('floor >= 2s'));
  assert.ok(badFloor.codeViolations[0].suggestedFix.includes('>= 2s'));
  assert.equal(badFloor.hasUnresolvedBlockers, false);
  assert.equal(badFloor.ticketReadinessWarning, null);

  // Clean patch on ticket with active unresolved blocker sets hasUnresolvedBlockers & ticketReadinessWarning
  const goodWithBlocker = verifyPatchAgainstSpec({
    issueContext,
    confluenceSpecs,
    blockerGraph: {
      unresolvedBlockers: [{ key: 'SEC-1', summary: 'Provision KMS', status: 'To Do', assignee: 'Unassigned', stalledDays: 5, depth: 1 }],
      stalledBlockers: [],
      cyclesDetected: [],
    },
    codeSnippetOrDiff: '+const retryBackoffMs = 3000;',
  });
  assert.equal(goodWithBlocker.shipVerdict, 'APPROVE_TO_SHIP');
  assert.equal(goodWithBlocker.codeComplianceScore, 100);
  assert.equal(goodWithBlocker.hasUnresolvedBlockers, true);
  assert.ok(typeof goodWithBlocker.ticketReadinessWarning === 'string' && goodWithBlocker.ticketReadinessWarning.includes('1 unresolved blocker(s)'));
});
