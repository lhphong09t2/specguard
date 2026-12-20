import test from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeHtmlEntities,
  extractConfluencePageIdsFromUrls,
  extractNumericClaims,
  extractStructuredRequirements,
  parseAdfDocument,
  parseStorageXhtml,
  sanitizeSearchPhrase,
  tokenizeConcept,
} from '../src/core/parsers.js';

test('PD-01 & PD-02 & PD-10: ADF parser extracts text link marks, embedCards, taskItems, panels, expands, and preserves spaces', () => {
  const adf = {
    type: 'doc',
    content: [
      {
        type: 'expand',
        attrs: { title: 'Expanded Security Note' },
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Read primary gateway spec',
                marks: [{ type: 'link', attrs: { href: 'https://demo.atlassian.net/wiki/spaces/SEC/pages/445566/Spec' } }],
              },
              { type: 'text', text: ' updated on ' },
              { type: 'date', attrs: { timestamp: '1766000000000' } },
            ],
          },
        ],
      },
      {
        type: 'embedCard',
        attrs: { url: 'https://demo.atlassian.net/wiki/pages/edit-v2/778899' },
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { state: 'TODO' },
            content: [{ type: 'text', text: 'Handlers MUST verify HMAC-SHA256 signatures.' }],
          },
          {
            type: 'taskItem',
            attrs: { state: 'DONE' },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Timeout <= 5s' }] }],
          },
        ],
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                content: [
                  { type: 'paragraph', content: [{ type: 'text', text: 'Retry timeout' }] },
                  { type: 'paragraph', content: [{ type: 'text', text: 'must stay <= 5s' }] },
                ],
              },
            ],
          },
        ],
      },
      {
        type: 'codeBlock',
        content: [{ type: 'text', text: 'const mustNotBecomeNormative = 1;' }],
      },
    ],
  };

  const parsed = parseAdfDocument(adf);
  assert.ok(parsed.text.includes('Handlers MUST verify HMAC-SHA256 signatures.'));
  assert.ok(parsed.text.includes('Timeout <= 5s'));
  assert.ok(parsed.text.includes('Retry timeout must stay <= 5s'));
  assert.ok(!parsed.text.includes('1766000000000'));
  assert.ok(parsed.links.some((u) => u.includes('445566')));
  assert.ok(parsed.links.some((u) => u.includes('778899')));

  const pageIds = extractConfluencePageIdsFromUrls([...parsed.links, 'pageId=321', 'https://x.atlassian.net/wiki/spaces/A/pages/9988']);
  assert.deepEqual(pageIds.sort(), ['321', '445566', '778899', '9988'].sort());

  const reqs = extractStructuredRequirements(parsed.clauses, 'CONFLUENCE_SPEC');
  assert.ok(reqs.some((r) => r.text.includes('verify HMAC-SHA256 signatures')));
  assert.ok(!reqs.some((r) => r.text.includes('mustNotBecomeNormative')));
});

test('PD-03 & PD-10: Storage XHTML preserves multi-paragraph table cells, CDATA code blocks, nested lists, and relational entities', () => {
  const xhtml = `
    <h2>Limits Table</h2>
    <table>
      <tr><td><p>Retry timeout</p></td><td><p>MUST stay &le; 5s</p></td></tr>
      <tr><td><p>Max retries</p></td><td><p>&le; 3 retries &amp; 256 KiB payload</p></td></tr>
    </table>
    <ac:structured-macro ac:name="info">
      <ac:parameter ac:name="title">Nested Guidance</ac:parameter>
      <ac:parameter ac:name="atlassian-macro-output-type">INLINE</ac:parameter>
      <ac:rich-text-body>
        <ul><li><p>Outer rule must run read-only</p><ul><li>Inner rule prohibits POST</li></ul></li></ul>
      </ac:rich-text-body>
    </ac:structured-macro>
    <ac:structured-macro ac:name="code">
      <ac:parameter ac:name="language">javascript</ac:parameter>
      <ac:plain-text-body><![CDATA[if (a > b && b < c) { router.post('/example'); }]]></ac:plain-text-body>
    </ac:structured-macro>
  `;

  const parsed = parseStorageXhtml(xhtml);
  assert.equal(decodeHtmlEntities('&le; &ge; &rsquo; &ldquo;hi&rdquo;'), '<= >= \' "hi"');
  assert.ok(parsed.clauses.some((c) => c.kind === 'table_row' && c.text === 'Retry timeout | MUST stay <= 5s'));
  assert.ok(parsed.clauses.some((c) => c.kind === 'list_item' && c.text.includes('Outer rule must run read-only')));
  assert.ok(parsed.clauses.some((c) => c.kind === 'list_item' && c.text.includes('Inner rule prohibits POST')));
  assert.ok(!parsed.text.includes('INLINE'));
  assert.ok(!parsed.text.includes(']]>'));

  const reqs = extractStructuredRequirements(parsed.clauses, 'CONFLUENCE_SPEC');
  assert.ok(!reqs.some((r) => r.text.includes("router.post('/example')")));
  const claims = extractNumericClaims(parsed.text);
  assert.ok(claims.some((c) => c.unitGroup === 'time' && c.normalizedValue === 5000));
});

test('PD-07: extractNumericClaims handles comma thousands, binary units, Unicode operators, and rejects version/HTTP/hash numbers', () => {
  const comma = extractNumericClaims('Timeout MUST NOT exceed 5,000 ms on gateway.');
  assert.equal(comma.length, 1);
  assert.equal(comma[0].normalizedValue, 5000);
  assert.equal(comma[0].unitGroup, 'time');

  const kib = extractNumericClaims('Payload limit ≤ 512 KiB (or 2 MiB max buffer).');
  assert.equal(kib.length, 2);
  assert.equal(kib[0].normalizedValue, 512);
  assert.equal(kib[1].normalizedValue, 2048);

  const strict = extractNumericClaims('Latency under 200 ms and concurrency more than 4 workers.');
  assert.equal(strict[0].comparatorHint, 'MAX');
  assert.equal(strict[0].strict, true);
  assert.equal(strict[1].comparatorHint, 'MIN');
  assert.equal(strict[1].strict, true);

  // Noise must yield 0 claims
  assert.equal(extractNumericClaims('Verify SHA256 signatures on Gateway v2 (SEC-12) retrying HTTP 500s cleanly.').length, 0);

  // Unit tokens like "ms" should not pollute topicTokens
  const topicCheck = extractNumericClaims('Webhook backoff <= 5s.');
  assert.ok(!topicCheck[0].topicTokens.includes('5s'));
});

test('PD-08 & BA-06: tokenizeConcept preserves status/https/cors, equates inflected synonyms, while sanitizeSearchPhrase stays unstemmed', () => {
  assert.ok(tokenizeConcept('Webhook status HTTPS CORS check').includes('status'));
  assert.ok(tokenizeConcept('Webhook status HTTPS CORS check').includes('https'));
  assert.ok(tokenizeConcept('Webhook status HTTPS CORS check').includes('cors'));

  const t1 = tokenizeConcept('validate signatures before parsing');
  const t2 = tokenizeConcept('validated signature when parsed');
  assert.deepEqual(t1.sort(), t2.sort());

  const phrase = sanitizeSearchPhrase('API Endpoints Latency Validate Signatures 2026', 5);
  assert.equal(phrase, 'api endpoints latency validate signatures');
});
