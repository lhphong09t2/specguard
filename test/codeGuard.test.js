import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compileSpecContracts,
  evaluateStaticConstant,
  parsePatchAddedLines,
  parsePatchWithContext,
  verifyPatchAgainstSpec,
} from '../src/core/codeGuard.js';

function makeIssue(key = 'SEC-100') {
  return {
    key,
    summary: 'Webhook Gateway Hardening',
    status: 'In Progress',
    descriptionText: 'Keep endpoints compliant.',
    clauses: [],
    comments: [],
    linkedConfluencePageIds: ['900100'],
  };
}

function makeSpec(clauses, id = '900100') {
  return [{
    id,
    title: 'Engineering Security Spec',
    url: `/wiki/spaces/ENG/pages/${id}`,
    versionNumber: 2,
    updatedAt: '2026-12-18T00:00:00Z',
    clauses: clauses.map((text, i) => ({ section: `Rule ${i + 1}`, kind: 'list_item', text })),
  }];
}

test('parsePatchAddedLines handles CRLF, timestamps, quoted paths, renames, nested +++ lines, partial diffs, and deletion-only diffs', () => {
  const diff = [
    'diff --git "a/src/dir with space/hook.ts" "b/src/dir with space/hook.ts"',
    'rename from src/old.ts',
    'rename to src/dir with space/hook.ts',
    '--- "a/src/dir with space/hook.ts"\t2026-12-18 09:00:00 +0000',
    '+++ "b/src/dir with space/hook.ts"\t2026-12-18 09:01:00 +0000',
    '@@ -10,4 +10,5 @@',
    ' const SEC = 1000;',
    '-const oldVal = 1;',
    '+++ counter;',
    '+const timeoutMs = 4 * SEC;',
    '\\ No newline at end of file',
  ].join('\r\n');

  const added = parsePatchAddedLines(diff);
  assert.equal(added.length, 2);
  assert.equal(added[0].file, 'src/dir with space/hook.ts');
  assert.equal(added[0].line, 11);
  assert.equal(added[0].text, '++ counter;');
  assert.equal(added[1].line, 12);
  assert.equal(added[1].text, 'const timeoutMs = 4 * SEC;');

  const partial = [
    ' const keep = true;',
    "-router.post('/webhook/status', () => {});",
    "+router.get('/webhook/status', () => {});",
  ].join('\n');
  const partialAdded = parsePatchAddedLines(partial);
  assert.equal(partialAdded.length, 1);
  assert.equal(partialAdded[0].text, "router.get('/webhook/status', () => {});");

  const rawMarkdownDivider = ['const x = 1;', '--- divider', 'const y = 2;'].join('\n');
  assert.equal(parsePatchAddedLines(rawMarkdownDivider).length, 3);

  const deletionDiff = [
    'diff --git a/src/routes/status.js b/src/routes/status.js',
    '--- a/src/routes/status.js',
    '+++ b/src/routes/status.js',
    '@@ -1,3 +1,1 @@',
    "-router.post('/webhook/status', h);",
    ' export const ok = true;',
  ].join('\n');
  const parsedDel = parsePatchWithContext(deletionDiff);
  assert.equal(parsedDel.deletionOnly, true);
  assert.equal(parsedDel.added.length, 0);

  const res = verifyPatchAgainstSpec({
    issueContext: makeIssue(),
    confluenceSpecs: makeSpec(['Webhook status endpoints MUST remain strictly read-only without POST write handlers.']),
    codeSnippetOrDiff: deletionDiff,
  });
  assert.equal(res.shipVerdict, 'APPROVE_TO_SHIP');
  assert.equal(res.deletionOnly, true);
});

test('verifyPatchAgainstSpec flags oversized truncated patches explicitly without throwing', () => {
  const huge = `${'+const x = 1;\n'.repeat(6000)}+const y = 2;`;
  const parsed = parsePatchWithContext(huge);
  assert.equal(parsed.truncated, true);
  const res = verifyPatchAgainstSpec({
    issueContext: makeIssue(),
    confluenceSpecs: makeSpec(['Webhook retry timeout MUST NOT exceed 5s.']),
    codeSnippetOrDiff: huge,
  });
  assert.equal(res.truncated, true);
});

test('evaluateStaticConstant supports precedence, hex, sci notation, bitshifts, exponentiation, block comments, and rejects prototype/NaN/overflow', () => {
  assert.equal(evaluateStaticConstant('3e4')?.value, 30000);
  assert.equal(evaluateStaticConstant('2.5e3')?.value, 2500);
  assert.equal(evaluateStaticConstant('0x7530')?.value, 30000);
  assert.equal(evaluateStaticConstant('2 ** 18')?.value, 262144);
  assert.equal(evaluateStaticConstant('256 << 10')?.value, 262144);
  assert.equal(evaluateStaticConstant('-(2 + 3) * 4')?.value, -20);
  assert.equal(evaluateStaticConstant('/* 30s */ 30_000')?.value, 30000);
  assert.equal(evaluateStaticConstant('30000 as const')?.value, 30000);
  assert.deepEqual(evaluateStaticConstant("'512KiB'"), { value: 512, explicitUnit: 'kb' });
  assert.deepEqual(evaluateStaticConstant("'2MiB'"), { value: 2, explicitUnit: 'mb' });
  assert.deepEqual(evaluateStaticConstant("'1h'"), { value: 1, explicitUnit: 'h' });

  // Malformed / unsafe inputs must return null
  for (const bad of ['1/0', '1e309', 'NaN', 'Infinity', '1.2.3', 'toString', 'constructor', 'prototype', '__proto__', 'process.exit(1)']) {
    assert.equal(evaluateStaticConstant(bad), null, `Expected null for ${bad}`);
  }
  const deepParens = `${'('.repeat(20)}1${')'.repeat(20)}`;
  assert.equal(evaluateStaticConstant(deepParens), null);
});

test('compileSpecContracts separates per-claim comparators (ranges & floor mentioning timeout) and ignores retention days', () => {
  const specs = makeSpec([
    'Minimum retry timeout MUST be >= 2s.',
    'Retry backoff must be at least 1s and at most 5s.',
    'Handlers MUST validate query parameters.',
    'Webhook handlers prohibit unauthenticated HTTP calls.',
    'Audit logs MUST be retained >= 90 days.',
    'Webhook retry MUST execute <= 3 retries and rate limit <= 100 requests.',
  ]);
  const contracts = compileSpecContracts(specs);
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_FLOOR' && c.domainKind === 'TIMEOUT_MS' && c.thresholdCanonical === 2000));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_FLOOR' && c.domainKind === 'TIMEOUT_MS' && c.thresholdCanonical === 1000));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_CEILING' && c.domainKind === 'TIMEOUT_MS' && c.thresholdCanonical === 5000));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_CEILING' && c.domainKind === 'COUNT_LIMIT' && c.unitGroup === 'retry' && c.thresholdCanonical === 3));
  assert.ok(contracts.some((c) => c.ruleType === 'NUMERIC_CEILING' && c.domainKind === 'COUNT_LIMIT' && c.unitGroup === 'request' && c.thresholdCanonical === 100));

  // No bogus REQUIRED_CRYPTO_VERIFY from "validate query params"
  assert.equal(contracts.some((c) => c.ruleType === 'REQUIRED_CRYPTO_VERIFY'), false);
  // No bogus NO_MUTATION from "prohibit unauthenticated HTTP calls"
  assert.equal(contracts.some((c) => c.ruleType === 'NO_MUTATION'), false);
  // No 90-day TIMEOUT_MS contract polluting retry delays
  assert.equal(contracts.some((c) => c.thresholdCanonical === 90 * 86400000), false);
});

test('CG-05 & CG-06: prevents 1000x comment multiplication and false breaches on pagination/count/TLS unrelated vars', () => {
  const specs = makeSpec([
    'Webhook retry timeout MUST NOT exceed 5s.',
    'Inbound payload limit MUST stay <= 256 KB.',
    'Retry backoff MUST be >= 2s.',
  ]);
  const compliant = [
    '+const RETRY_TIMEOUT = 5 * 1000; // 5s',
    '+const MAX_PAYLOAD = 256 * 1024; // 256 KB',
    '+const SMALL_PAYLOAD = 512;',
    '+const pageSize = 500;',
    '+const retryCount = 3;',
    '+const cacheTtlMs = 60000;',
    '+const rows = db.query({ limit: 500 });',
    '+const retryBackoffMs = 2500;',
  ].join('\n');

  const res = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: compliant });
  assert.equal(res.shipVerdict, 'APPROVE_TO_SHIP', JSON.stringify(res.codeViolations));
  assert.equal(res.codeViolations.length, 0);
});

test('CG-01 security bypasses caught: unused import, comment mention, same-line order, multi-handler, Python/Go/Spring, express.json pre-parse', () => {
  const specs = makeSpec(['Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.']);

  const bypasses = [
    {
      name: 'unused import',
      code: "+import { verifyHmacSha256 } from './crypto.js';\n+router.post('/w', (req, res) => res.json(JSON.parse(req.rawBody)));",
    },
    {
      name: 'comment fake crypto',
      code: "+// file: src/routes/webhook.js\n+const body = JSON.parse(req.rawBody); // TODO add hmac signature",
    },
    {
      name: 'same line parse before verify',
      code: "+// file: src/routes/webhook.js\n+const body = JSON.parse(req.rawBody); verifyHmacSha256(req.rawBody);",
    },
    {
      name: 'second unverified handler in same file',
      code: [
        '+// file: src/routes/webhook.js',
        '+router.get("/a", (req, res) => { verifyHmacSha256(req.rawBody); return res.json(JSON.parse(req.rawBody)); });',
        '+router.post("/b", (req, res) => { return res.json(JSON.parse(req.rawBody)); });',
      ].join('\n'),
    },
    {
      name: 'express.json middleware before signature',
      code: "+// file: src/webhook.js\n+app.use(express.json());\n+app.post('/w', (req, res) => { verifySignature(req); });",
    },
    {
      name: 'python json.loads before compare_digest',
      code: "+# file: app/webhook.py\n+data = json.loads(request.data)\n+hmac.compare_digest(sig, expected)",
    },
  ];

  for (const b of bypasses) {
    const out = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: b.code });
    assert.equal(out.shipVerdict, 'BLOCK_DO_NOT_SHIP', `Bypass "${b.name}" should have been blocked!`);
    assert.ok(out.codeViolations.some((v) => v.ruleType === 'REQUIRED_CRYPTO_VERIFY'), `Expected crypto breach for ${b.name}`);
  }

  // Non-webhook utility file reading config must NOT trigger false HMAC missing
  const configFile = [
    '+// file: src/utils/config.js',
    '+export function loadConfig(raw) { return JSON.parse(raw); }',
  ].join('\n');
  const safeCfg = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: configFile });
  assert.equal(safeCfg.shipVerdict, 'APPROVE_TO_SHIP');

  // Context verify line before added JSON.parse in incremental hunk passes!
  const incremental = [
    'diff --git a/src/routes/webhook.js b/src/routes/webhook.js',
    '--- a/src/routes/webhook.js',
    '+++ b/src/routes/webhook.js',
    '@@ -10,2 +10,3 @@',
    '   if (!verifyHmacSha256(req.rawBody, sig)) return res.status(401);',
    '+  const parsed = JSON.parse(req.rawBody);',
    '   return res.json(parsed);',
  ].join('\n');
  const okInc = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: incremental });
  assert.equal(okInc.shipVerdict, 'APPROVE_TO_SHIP');
});

test('CG-07, CG-08, CG-10, CG-12: detects multi-framework mutations, TypeScript/inline objects, negative timeouts, strict < bounds, complex setTimeout, and loggers while shielding comments/fetch', () => {
  const specs = makeSpec([
    'Webhook status endpoints MUST remain strictly read-only without POST write handlers.',
    'Webhook retry timeout MUST stay < 5s.',
    'Payload limit MUST stay <= 2 MB.',
    'Secrets and API tokens must never be logged.',
  ]);

  // False positives should be 0
  const fpCode = [
    '+/* router.post("/webhook/status", h); */',
    '+// console.log(webhookSecret)',
    '+const note = "never call router.post()";',
    '+console.error("Missing webhookSecret env var");',
    '+const out = await fetch("/downstream", { method: "POST", body: JSON.stringify({ ok: true }) });',
    '+const delayMs = 4000;',
    '+const payloadBytes = 1024;',
  ].join('\n');
  const fpRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: fpCode });
  assert.equal(fpRes.shipVerdict, 'APPROVE_TO_SHIP', JSON.stringify(fpRes.codeViolations));

  // Multi-framework mutations + TS + setTimeout callback comma + console.log(Date.now(), secret)
  const catches = [
    '+statusRouter.post("/webhook/status", h);',
    '+router.route("/s").delete(h);',
    '+export async function POST(req) { return new Response("ok"); }',
    '+@bp.post("/status")',
    '+@PostMapping("/status")',
    '+const retryTimeoutMs: number = 3e4;',
    '+const retryTimeoutMs = -1;',
    '+const delayMs = 5000;', // strict < 5s should breach at 5000!
    '+const cfg = { retries: 2, timeoutMs: 30000 };',
    "+app.use(express.json({ limit: '4m' }));",
    "+app.use(express.json({ limit: '3MiB' }));",
    '+setTimeout(() => notify(a, b), 30000, ctx);',
    '+console.log(Date.now(), api_key);',
    '+logger.info({ userId, webhookSecret });',
  ];

  for (const line of catches) {
    const out = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: line });
    assert.equal(out.shipVerdict, 'BLOCK_DO_NOT_SHIP', `Expected breach for: ${line}`);
  }
});

test('Universal compiler rules: UNSAFE_SINK, TRANSPORT_HTTPS, NO_WILDCARD_CORS, and COUNT_LIMIT', () => {
  const specs = makeSpec([
    'Handlers MUST NOT use eval, innerHTML, or raw SQL injection.',
    'All upstream webhooks MUST use HTTPS only (never plaintext HTTP).',
    'API responses prohibit wildcard * CORS policies.',
    'Outbound retries MUST NOT exceed 3 retries.',
  ]);

  const contracts = compileSpecContracts(specs);
  assert.ok(contracts.some((c) => c.patternKind === 'UNSAFE_SINK'));
  assert.ok(contracts.some((c) => c.patternKind === 'TRANSPORT_HTTPS'));
  assert.ok(contracts.some((c) => c.patternKind === 'NO_WILDCARD_CORS'));
  assert.ok(contracts.some((c) => c.domainKind === 'COUNT_LIMIT' && c.unitGroup === 'retry'));

  const badDiff = [
    '+const res = eval(req.body.expr);',
    "+const endpoint = 'http://payments.partner.test/hook';",
    "+app.use(cors({ origin: '*' }));",
    '+const maxRetries = 6;',
  ].join('\n');
  const blocked = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: badDiff });
  assert.equal(blocked.shipVerdict, 'BLOCK_DO_NOT_SHIP');
  assert.equal(blocked.codeViolations.length, 4);

  const safeDiff = [
    '+const parsed = JSON.parse(raw);',
    "+const endpoint = 'https://payments.partner.test/hook';",
    "+const localDev = 'http://localhost:8080/health';",
    "+app.use(cors({ origin: ['https://app.example.com'] }));",
    '+const maxRetries = 2;',
  ].join('\n');
  const approved = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: safeDiff });
  assert.equal(approved.shipVerdict, 'APPROVE_TO_SHIP', JSON.stringify(approved.codeViolations));
});

test('Multi-file evalEnv isolation prevents constant leakage across files', () => {
  const specs = makeSpec(['Webhook retry timeout MUST NOT exceed 5s.']);
  const multiFile = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1,1 +1,1 @@',
    '+const SCALE = 1000;',
    'diff --git a/src/b.js b/src/b.js',
    '--- a/src/b.js',
    '+++ b/src/b.js',
    '@@ -1,1 +1,1 @@',
    '+const retryTimeoutMs = 30 * SCALE;',
  ].join('\n');
  const res = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: multiFile });
  // SCALE defined in a.js must not leak into b.js
  assert.equal(res.codeViolations.length, 0);
});

test('C1, C4, C5: truncated patches fail closed, JS private # fields are not stripped, and RegExp.exec / arithmetic do not false-positive', () => {
  const specs = makeSpec([
    'Handlers MUST NOT use eval, innerHTML, or raw SQL injection.',
    'Webhook retry timeout MUST NOT exceed 5s.',
  ]);

  // C1: >64KB patch hiding eval() past 64KB must NEVER return APPROVE_TO_SHIP
  const pad = Array.from({ length: 3600 }, (_, i) => `+const okLine${i} = ${i % 1000};`).join('\n');
  const hugePatch = `${pad}\n+eval(req.body.code);\n`;
  assert.ok(hugePatch.length > 65536);
  const truncRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: hugePatch });
  assert.equal(truncRes.truncated, true);
  assert.equal(truncRes.shipVerdict, 'WARN_REVIEW_DRIFT');
  assert.ok(truncRes.codeComplianceScore <= 75);
  assert.ok(typeof truncRes.truncationWarning === 'string' && truncRes.truncationWarning.includes('64 KB'));

  // C5: JS private class field `this.#k; eval(...)` must still detect eval()
  const jsPriv = [
    'diff --git a/src/handler.js b/src/handler.js',
    '--- a/src/handler.js',
    '+++ b/src/handler.js',
    '@@ -1,1 +1,2 @@',
    '+this.#k; eval(req.body.code);',
  ].join('\n');
  const privRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: jsPriv });
  assert.equal(privRes.shipVerdict, 'BLOCK_DO_NOT_SHIP');

  // While Python # comment in .py continues to be ignored
  const pyComment = [
    'diff --git a/worker.py b/worker.py',
    '--- a/worker.py',
    '+++ b/worker.py',
    '@@ -1,1 +1,2 @@',
    '+# never call eval(x) here',
    '+timeout_ms = 2000',
  ].join('\n');
  const pyRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: pyComment });
  assert.equal(pyRes.shipVerdict, 'APPROVE_TO_SHIP', JSON.stringify(pyRes.codeViolations));

  // C4: RegExp .exec() and arithmetic addition `update + offset` must NOT false-positive, while child_process.exec / SQL interpolation DO fail
  const safeJs = [
    'diff --git a/src/parse.js b/src/parse.js',
    '--- a/src/parse.js',
    '+++ b/src/parse.js',
    '@@ -1,1 +1,3 @@',
    '+const m = /a(b)/.exec(input);',
    '+const nextCursor = update + offset;',
  ].join('\n');
  const safeRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: safeJs });
  assert.equal(safeRes.shipVerdict, 'APPROVE_TO_SHIP', JSON.stringify(safeRes.codeViolations));

  const sqlUnsafe = [
    'diff --git a/src/db.js b/src/db.js',
    '--- a/src/db.js',
    '+++ b/src/db.js',
    '@@ -1,1 +1,2 @@',
    '+const rows = db.query(`SELECT * FROM users WHERE id = ${req.params.id}`);',
  ].join('\n');
  const sqlRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: sqlUnsafe });
  assert.equal(sqlRes.shipVerdict, 'BLOCK_DO_NOT_SHIP');

  const execUnsafe = [
    'diff --git a/src/cmd.js b/src/cmd.js',
    '--- a/src/cmd.js',
    '+++ b/src/cmd.js',
    '@@ -1,1 +1,2 @@',
    '+child_process.exec(req.body.cmd);',
  ].join('\n');
  const execRes = verifyPatchAgainstSpec({ issueContext: makeIssue(), confluenceSpecs: specs, codeSnippetOrDiff: execUnsafe });
  assert.equal(execRes.shipVerdict, 'BLOCK_DO_NOT_SHIP');
});
