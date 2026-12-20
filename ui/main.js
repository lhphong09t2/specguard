import { invoke, router, view } from '@forge/bridge';

const SVG_NS = 'http://www.w3.org/2000/svg';
const FORGE_APP_ID = '0071504c-b673-4e07-8801-12b7afafaada';

const ICONS = {
  check:       [['circle', { cx: 8, cy: 8, r: 6.25 }], ['path', { d: 'M5.5 8.25l1.75 1.75 3.25-3.5' }]],
  block:       [['path', { d: 'M5.6 1.75h4.8l3.85 3.85v4.8l-3.85 3.85H5.6L1.75 10.4V5.6z' }], ['path', { d: 'M6 6l4 4M10 6l-4 4' }]],
  warn:        [['path', { d: 'M8 2.25l6.25 11H1.75z' }], ['path', { d: 'M8 6.5v3M8 11.6v.05' }]],
  eye:         [['path', { d: 'M1.75 8S4.25 3.75 8 3.75 14.25 8 14.25 8 11.75 12.25 8 12.25 1.75 8 1.75 8z' }], ['circle', { cx: 8, cy: 8, r: 2 }]],
  noWrite:     [['path', { d: 'M10.5 2.75l2.75 2.75-7.5 7.5H3v-2.75z' }], ['path', { d: 'M2 2l12 12' }]],
  gauge:       [['path', { d: 'M2.5 12a5.5 5.5 0 1 1 11 0' }], ['path', { d: 'M8 12l2.5-3.5' }]],
  key:         [['circle', { cx: 5.5, cy: 10.5, r: 2.75 }], ['path', { d: 'M7.5 8.5l6-6M11.5 4.5l1.75 1.75M9.75 6.25l1.25 1.25' }]],
  polarity:    [['path', { d: 'M2.5 5.5h9M9 3l2.5 2.5L9 8M13.5 10.5h-9M7 8l-2.5 2.5L7 13' }]],
  docMissing:  [['path', { d: 'M9.5 1.75H4.25a1 1 0 0 0-1 1v10.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V4.75z' }], ['path', { d: 'M9.5 1.75v3h3M6 9.5h4' }]],
  commentPlus: [['path', { d: 'M2.25 3.25a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6.5l-3 2.5v-2.5h-.25a1 1 0 0 1-1-1z' }], ['path', { d: 'M8 4.75v3.5M6.25 6.5h3.5' }]],
  log:         [['path', { d: 'M1.75 3.25h12.5v9.5H1.75z' }], ['path', { d: 'M4.5 6.5L6.5 8l-2 1.5M8.5 10h3' }]],
  clock:       [['circle', { cx: 8, cy: 8, r: 6.25 }], ['path', { d: 'M8 4.75V8l2.25 1.5' }]],
  unlink:      [['path', { d: 'M7 4.25l1.25-1.25a2.65 2.65 0 0 1 3.75 3.75L10.75 8M9 11.75l-1.25 1.25a2.65 2.65 0 0 1-3.75-3.75L5.25 8M2.5 2.5l1.5 1.5M12 12l1.5 1.5' }]],
  chain:       [['circle', { cx: 4, cy: 3.5, r: 1.75 }], ['circle', { cx: 4, cy: 12.5, r: 1.75 }], ['circle', { cx: 12, cy: 6, r: 1.75 }], ['path', { d: 'M4 5.25v5.5M12 7.75v.5a2.5 2.5 0 0 1-2.5 2.5H5.75' }]],
  copy:        [['path', { d: 'M5.75 5.75h7.5v7.5h-7.5z' }], ['path', { d: 'M10.25 5.75v-2a1 1 0 0 0-1-1h-5.5a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h2' }]],
  chevron:     [['path', { d: 'M4.5 6.25L8 9.75l3.5-3.5' }]],
  refresh:     [['path', { d: 'M13.25 8a5.25 5.25 0 1 1-1.54-3.71M13.25 2.75v3h-3' }]],
  sparkle:     [['path', { d: 'M8 1.75l1.4 3.85L13.25 7 9.4 8.4 8 12.25 6.6 8.4 2.75 7 6.6 5.6z' }]],
};

const PATTERN_UI = {
  NO_SECRET_LOG:    { icon: 'log',   label: 'No secrets in logs',      pill: 'Secret logging' },
  UNSAFE_SINK:      { icon: 'block', label: 'No unsafe code sinks',    pill: 'Unsafe sink' },
  TRANSPORT_HTTPS:  { icon: 'key',   label: 'HTTPS transport only',    pill: 'HTTPS only' },
  NO_WILDCARD_CORS: { icon: 'block', label: 'No wildcard CORS origin', pill: 'CORS policy' },
};

const RULE_UI = {
  NO_MUTATION:                { icon: 'noWrite',     label: 'Read-only endpoint',         pill: 'No writes' },
  NUMERIC_CEILING:            { icon: 'gauge',       label: 'Stays under limit',          pill: 'Limit' },
  NUMERIC_FLOOR:              { icon: 'gauge',       label: 'Meets minimum floor',        pill: 'Minimum' },
  REQUIRED_CRYPTO_VERIFY:     { icon: 'key',         label: 'Signature checked first',    pill: 'Crypto verify' },
  PROHIBITION_PATTERN:        { icon: 'log',         label: 'Forbidden code pattern',     pill: 'Guardrail' },
  NO_SECRET_LOGGING:          { icon: 'log',         label: 'No secrets in logs',         pill: 'Secret logging' },
  POLARITY_CONTRADICTION:     { icon: 'polarity',    label: 'Contradicts the spec',       pill: 'Opposite rule' },
  NUMERIC_THRESHOLD_MISMATCH: { icon: 'gauge',       label: 'Threshold mismatch',         pill: 'Mismatch' },
  MISSING_REQUIREMENT:        { icon: 'docMissing',  label: 'Requirement not covered',    pill: 'Missing' },
  COMMENT_SCOPE_CREEP:        { icon: 'commentPlus', label: 'Comment adds unscoped work', pill: 'Scope creep' },
  STALE_SPEC_LAG:             { icon: 'clock',       label: 'Spec & ticket out of sync',  pill: 'Stale spec' },
  UNLINKED_CONFLUENCE_SPEC:   { icon: 'unlink',      label: 'No spec linked',             pill: 'Unlinked' },
  SPEC_ACCESS_DENIED:         { icon: 'key',         label: 'Linked spec inaccessible',   pill: 'Permission' },
  IMPLICIT_SPEC_DISCOVERY_ONLY:{ icon: 'docMissing', label: 'Matched via search only',    pill: 'Link spec' },
  UNRESOLVED_BLOCKERS:        { icon: 'chain',       label: 'Open upstream blockers',     pill: 'Blocked' },
  CYCLIC_BLOCKER_CHAIN:       { icon: 'chain',       label: 'Circular dependency cycle',  pill: 'Cycle' },
};

const VERDICT_UI = {
  BLOCK_DO_NOT_SHIP: { icon: 'block', tone: 'danger',  title: (n) => `Don't ship — ${n} rule${n === 1 ? '' : 's'} broken` },
  WARN_REVIEW_DRIFT: { icon: 'warn',  tone: 'warning', title: (_n, truncated) => (truncated ? 'Review — patch truncated (>64 KB)' : 'Review — drift or warning') },
  APPROVE_TO_SHIP:   { icon: 'check', tone: 'success', title: (n) => `Patch passes all ${n} rules` },
};

const SAMPLE_FAILING_DIFF = [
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

const SAMPLE_FIXED_DIFF = [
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

const SAMPLE_CONTRACTS = [
  {
    id: 'SAMPLE-1-NO-MUTATION',
    ruleType: 'NO_MUTATION',
    severity: 'CRITICAL',
    summary: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.',
    specTitle: 'Sample Payments Webhook v2 Spec',
    specSection: 'Security Guardrails',
    specQuote: 'Webhook status endpoints MUST remain strictly read-only without POST write handlers.',
  },
  {
    id: 'SAMPLE-2-MAX-TIMEOUT',
    ruleType: 'NUMERIC_CEILING',
    severity: 'HIGH',
    comparator: 'MAX',
    domainKind: 'TIMEOUT_MS',
    thresholdCanonical: 5000,
    thresholdRaw: '5s',
    summary: 'Latency/timeout must stay <= 5s',
    specTitle: 'Sample Payments Webhook v2 Spec',
    specSection: 'Latency Budget',
    specQuote: 'Webhook retry timeout MUST NOT exceed 5s.',
  },
  {
    id: 'SAMPLE-3-MAX-PAYLOAD',
    ruleType: 'NUMERIC_CEILING',
    severity: 'HIGH',
    comparator: 'MAX',
    domainKind: 'PAYLOAD_BYTES',
    thresholdCanonical: 262144,
    thresholdRaw: '256 KB',
    summary: 'Payload size must stay <= 256 KB',
    specTitle: 'Sample Payments Webhook v2 Spec',
    specSection: 'Payload Caps',
    specQuote: 'Inbound payload limit MUST stay <= 256 KB.',
  },
  {
    id: 'SAMPLE-4-CRYPTO-VERIFY',
    ruleType: 'REQUIRED_CRYPTO_VERIFY',
    severity: 'CRITICAL',
    requireBeforeParse: true,
    summary: 'Cryptographic signature/HMAC verification required strictly BEFORE JSON parsing',
    specTitle: 'Sample Payments Webhook v2 Spec',
    specSection: 'Authentication',
    specQuote: 'Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.',
  },
];

function plural(count, one, many = `${one}s`) {
  return count === 1 ? one : many;
}

function humanize(code) {
  const s = String(code || 'Notice').trim();
  if (!s) return 'Notice';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, ' ');
}

function severityTone(sev) {
  const s = String(sev || '').toUpperCase();
  if (s === 'CRITICAL' || s === 'BLOCKED') return 'danger';
  if (s === 'HIGH' || s === 'MEDIUM' || s === 'REVIEW_DRIFT') return 'warning';
  if (s === 'READY' || s === 'LOW') return s === 'READY' ? 'success' : 'info';
  return 'info';
}

function formatHumanSummary(summary) {
  return String(summary || '').replace(/`/g, '').replace(/<=/g, '≤').replace(/>=/g, '≥');
}

function ruleMeta(item) {
  if (item?.patternKind && PATTERN_UI[item.patternKind]) {
    return PATTERN_UI[item.patternKind];
  }
  const key = item?.ruleType || item?.id || '';
  const base = RULE_UI[key];
  if (key === 'NUMERIC_CEILING' || key === 'NUMERIC_FLOOR') {
    const cleanSum = formatHumanSummary(item?.summary || '')
      .replace(/^Latency\/timeout must stay\s*/i, 'Timeout ')
      .replace(/^Payload size must stay\s*/i, 'Payload ');
    return {
      icon: 'gauge',
      label: cleanSum || (base ? base.label : humanize(key)),
      pill: item.comparator === 'MIN' ? 'Minimum' : 'Limit',
    };
  }
  if (base) return base;
  return { icon: 'warn', label: humanize(key), pill: humanize(key) };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function icon(name, { size = 16, label, className = '' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs = {
    viewBox: '0 0 16 16',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.75,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    class: `sg-ico${className ? ` ${className}` : ''}`,
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, String(v));
  if (label) {
    svg.setAttribute('role', 'img');
    const titleEl = document.createElementNS(SVG_NS, 'title');
    titleEl.textContent = label;
    svg.append(titleEl);
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  for (const [tag, shapeAttrs] of ICONS[name] || ICONS.warn) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(shapeAttrs)) child.setAttribute(k, String(v));
    svg.append(child);
  }
  return svg;
}

function gauge(value, tone, caption, size = 36) {
  const bounded = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 36 36');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('class', 'sg-gauge');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', `${caption} ${bounded} of 100`);

  const mk = (cls, dash) => {
    const c = document.createElementNS(SVG_NS, 'circle');
    const cAttrs = {
      cx: 18,
      cy: 18,
      r: 15.9155,
      fill: 'none',
      'stroke-width': 3.5,
      class: cls,
      'stroke-dasharray': dash,
      transform: 'rotate(-90 18 18)',
      'stroke-linecap': 'round',
    };
    for (const [k, v] of Object.entries(cAttrs)) c.setAttribute(k, String(v));
    return c;
  };

  const t = document.createElementNS(SVG_NS, 'text');
  t.setAttribute('x', '18');
  t.setAttribute('y', '18');
  t.setAttribute('text-anchor', 'middle');
  t.setAttribute('dominant-baseline', 'central');
  t.setAttribute('class', 'sg-gauge-num');
  t.textContent = String(bounded);

  s.append(mk('sg-gauge-track', '100 0'), mk(`sg-gauge-arc is-${tone}`, `${bounded} 100`), t);
  return s;
}

function diffWindow(diffText, targetLine, ctx = 2) {
  const text = String(diffText || '');
  if (!text.trim()) return [];
  const rows = [];
  let n = 1;
  let sawHunk = false;
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (h) {
      n = Number.parseInt(h[1], 10) || 1;
      sawHunk = true;
      continue;
    }
    if (/^(diff |--- |\+\+\+ |index )/.test(raw)) continue;
    if (sawHunk && raw.startsWith('-')) {
      rows.push({ no: '', mark: '-', code: raw.slice(1), cls: 'del' });
      continue;
    }
    if (sawHunk) {
      const isAdd = raw.startsWith('+');
      rows.push({ no: n, mark: isAdd ? '+' : ' ', code: raw.startsWith('+') || raw.startsWith(' ') ? raw.slice(1) : raw, cls: isAdd ? 'add' : 'ctx' });
      n += 1;
    } else {
      const isAdd = raw.startsWith('+');
      rows.push({ no: n, mark: isAdd ? '+' : ' ', code: isAdd ? raw.slice(1) : raw, cls: isAdd ? 'add' : 'ctx' });
      n += 1;
    }
  }
  return rows
    .filter((r) => r.no === '' || Math.abs(r.no - targetLine) <= ctx)
    .map((r) => ({ ...r, breach: r.no === targetLine }));
}

function buildSegmentedBar(segments, ariaLabel, rightLegend) {
  const wrap = el('div', 'sg-seg-wrap');
  const bar = el('div', 'sg-seg-bar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', ariaLabel);
  if (segments.length === 0) {
    bar.append(el('span', 'sg-seg is-untested'));
  } else {
    for (const seg of segments) {
      const s = el('span', `sg-seg is-${seg.tone}`);
      if (seg.title) s.setAttribute('title', seg.title);
      bar.append(s);
    }
  }
  wrap.append(bar);
  if (ariaLabel || rightLegend) {
    const leg = el('div', 'sg-seg-legend');
    leg.append(el('span', null, ariaLabel), el('span', null, rightLegend || ''));
    wrap.append(leg);
  }
  return wrap;
}

function renderSeverityChips(items, activeFilter, onChange) {
  const counts = { ALL: items.length, CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  for (const item of items) {
    const s = String(item.severity || 'MEDIUM').toUpperCase();
    if (counts[s] !== undefined) counts[s] += 1;
  }
  const nonZeroSevs = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].filter((k) => counts[k] > 0);
  if (nonZeroSevs.length <= 1) return null;

  const row = el('div', 'sg-chip-row');
  const mkChip = (key, label) => {
    const btn = el('button', 'sg-chip', label);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', activeFilter === key ? 'true' : 'false');
    btn.addEventListener('click', () => onChange(key));
    return btn;
  };
  row.append(mkChip('ALL', `All ${counts.ALL}`));
  for (const sev of nonZeroSevs) {
    row.append(mkChip(sev, `${humanize(sev)} ${counts[sev]}`));
  }
  return row;
}

function openRelativeLink(urlPath, siteUrl) {
  const raw = String(urlPath || '').trim();
  if (!raw) return;
  const full = /^https?:\/\//i.test(raw) ? raw : `${String(siteUrl || '').replace(/\/$/, '')}${raw.startsWith('/') ? '' : '/'}${raw}`;
  if (router?.open) {
    router.open(full).catch(() => {});
  }
}

function createLinkElement(text, hrefPath, siteUrl, className = '') {
  const a = el('a', className, text);
  const fullHref = /^https?:\/\//i.test(hrefPath)
    ? hrefPath
    : (siteUrl ? `${String(siteUrl).replace(/\/$/, '')}${hrefPath.startsWith('/') ? '' : '/'}${hrefPath}` : '#');
  a.setAttribute('href', fullHref);
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer');
  a.addEventListener('click', (ev) => {
    if (router?.open) {
      ev.preventDefault();
      openRelativeLink(hrefPath, siteUrl);
    }
  });
  return a;
}

function buildLozenge(text, tone = 'info') {
  return el('span', `sg-lozenge is-${tone}`, text);
}

function evaluateSampleSandbox(issueKey, diffText) {
  const rawLines = String(diffText || '').replace(/\r\n/g, '\n').split('\n');
  const added = [];
  let file = 'src/routes/status.js';
  let lineNo = 1;
  let inHunk = false;
  for (const raw of rawLines) {
    const f = raw.match(/^\+\+\+\s+(.+)$/);
    if (f && !inHunk) { file = f[1].replace(/^b\//, ''); continue; }
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (h) { lineNo = Number.parseInt(h[1], 10) || 1; inHunk = true; continue; }
    if (inHunk) {
      if (raw.startsWith('-')) continue;
      if (raw.startsWith('+')) added.push({ file, line: lineNo, text: raw.slice(1) });
      lineNo += 1;
    } else if (!raw.startsWith('diff ') && !raw.startsWith('--- ')) {
      added.push({ file, line: lineNo, text: raw.startsWith('+') ? raw.slice(1) : raw });
      lineNo += 1;
    }
  }
  const violations = [];
  const violatedIds = new Set();

  for (const e of added) {
    if (/\b(?:router|app)\s*\.\s*(post|put|patch|delete)\s*\(/i.test(e.text)) {
      violatedIds.add(SAMPLE_CONTRACTS[0].id);
      violations.push({
        contractId: SAMPLE_CONTRACTS[0].id,
        ruleType: 'NO_MUTATION',
        severity: 'CRITICAL',
        diffFile: e.file,
        diffLine: e.line,
        codeLine: e.text.trim(),
        specTitle: SAMPLE_CONTRACTS[0].specTitle,
        specSection: SAMPLE_CONTRACTS[0].specSection,
        specQuote: SAMPLE_CONTRACTS[0].specQuote,
        mismatchDetail: 'Write HTTP route added on a read-only status endpoint.',
        suggestedFix: 'Expose a read-only GET handler instead of POST.',
      });
      break;
    }
  }
  for (const e of added) {
    if (/timeout/i.test(e.text) && (e.text.includes('30') || /30000/.test(e.text))) {
      violatedIds.add(SAMPLE_CONTRACTS[1].id);
      violations.push({
        contractId: SAMPLE_CONTRACTS[1].id,
        ruleType: 'NUMERIC_CEILING',
        severity: 'HIGH',
        diffFile: e.file,
        diffLine: e.line,
        codeLine: e.text.trim(),
        specTitle: SAMPLE_CONTRACTS[1].specTitle,
        specSection: SAMPLE_CONTRACTS[1].specSection,
        specQuote: SAMPLE_CONTRACTS[1].specQuote,
        mismatchDetail: 'Retry timeout 30000 ms exceeds Confluence cap <= 5s (5000 ms).',
        suggestedFix: 'const WEBHOOK_RETRY_TIMEOUT_MS = 5000;',
      });
      break;
    }
  }
  for (const e of added) {
    if (/payload|limit/i.test(e.text) && /['"`]2mb['"`]/i.test(e.text)) {
      violatedIds.add(SAMPLE_CONTRACTS[2].id);
      violations.push({
        contractId: SAMPLE_CONTRACTS[2].id,
        ruleType: 'NUMERIC_CEILING',
        severity: 'HIGH',
        diffFile: e.file,
        diffLine: e.line,
        codeLine: e.text.trim(),
        specTitle: SAMPLE_CONTRACTS[2].specTitle,
        specSection: SAMPLE_CONTRACTS[2].specSection,
        specQuote: SAMPLE_CONTRACTS[2].specQuote,
        mismatchDetail: 'Payload limit 2 MB exceeds Confluence limit <= 256 KB.',
        suggestedFix: 'const MAX_PAYLOAD_BYTES = 256 * 1024;',
      });
      break;
    }
  }
  const parseEntry = added.find((e) => /\bJSON\.parse\b/.test(e.text));
  const verifyEntry = added.find((e) => /\b(?:verifyHmacSha256|timingSafeEqual|createHmac)\b/.test(e.text));
  if (parseEntry && (!verifyEntry || parseEntry.line < verifyEntry.line)) {
    violatedIds.add(SAMPLE_CONTRACTS[3].id);
    violations.push({
      contractId: SAMPLE_CONTRACTS[3].id,
      ruleType: 'REQUIRED_CRYPTO_VERIFY',
      severity: 'CRITICAL',
      diffFile: parseEntry.file,
      diffLine: parseEntry.line,
      codeLine: parseEntry.text.trim(),
      specTitle: SAMPLE_CONTRACTS[3].specTitle,
      specSection: SAMPLE_CONTRACTS[3].specSection,
      specQuote: SAMPLE_CONTRACTS[3].specQuote,
      mismatchDetail: 'JSON.parse called without prior HMAC-SHA256 verification.',
      suggestedFix: 'Call verifyHmacSha256(req.rawBody, sig) strictly before JSON.parse.',
    });
  }

  const passed = SAMPLE_CONTRACTS.filter((c) => !violatedIds.has(c.id));
  const score = Math.max(0, 100 - violations.length * 25);
  return {
    issueKey: issueKey || 'SANDBOX',
    shipVerdict: violations.length > 0 ? 'BLOCK_DO_NOT_SHIP' : 'APPROVE_TO_SHIP',
    codeComplianceScore: violations.length === 0 ? 100 : score,
    specDriftScore: 0,
    hasUnresolvedBlockers: false,
    ticketReadinessWarning: null,
    compiledContracts: SAMPLE_CONTRACTS,
    passedContracts: passed,
    codeViolations: violations,
    analyzedLinesCount: added.length,
    isSampleSandbox: true,
  };
}

function createToastController() {
  const toast = el('div', 'sg-toast-float');
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  document.body.append(toast);
  let timer = null;

  return function showToast(text, tone = 'success') {
    toast.replaceChildren(icon(tone === 'success' ? 'check' : 'warn', { size: 15 }), el('span', null, text));
    toast.className = `sg-toast-float is-${tone} is-visible`;
    clearTimeout(timer);
    timer = setTimeout(() => toast.classList.remove('is-visible'), 2000);
  };
}

function mountClipboardFallback(container, labelText, textValue) {
  const existing = container.querySelector('.sg-copy-fallback');
  if (existing) existing.remove();
  const box = el('div', 'sg-copy-fallback');
  const head = el('div', 'sg-section-head');
  head.append(el('span', null, `${labelText} — select and copy:`));
  const closeBtn = el('button', 'sg-link-btn', 'Dismiss');
  closeBtn.type = 'button';
  closeBtn.addEventListener('click', () => box.remove());
  head.append(closeBtn);
  const ta = el('textarea');
  ta.readOnly = true;
  ta.value = textValue;
  box.append(head, ta);
  container.append(box);
  ta.focus();
  ta.select();
}

function renderConfluenceBylineView(root, data, siteUrl, showToast) {
  document.documentElement.setAttribute('data-surface', 'byline');
  document.body.setAttribute('data-surface', 'byline');
  const shell = el('div', 'sg-shell');
  shell.setAttribute('data-surface', 'byline');

  const page = data.page || {};
  const contracts = Array.isArray(data.compiledContracts) ? data.compiledContracts : [];
  const comps = Array.isArray(data.issueComparisons) ? data.issueComparisons : [];
  const blockedCount = comps.filter((c) => c.readinessStatus === 'BLOCKED').length;
  const driftCount = comps.filter((c) => c.readinessStatus === 'REVIEW_DRIFT').length;
  const alignedCount = comps.filter((c) => c.readinessStatus === 'READY').length;
  const worst = comps[0] || null;

  let tone = 'success';
  let headline = 'All linked tickets aligned';
  let score = worst ? Math.max(0, 100 - (worst.driftScore || 0)) : 100;

  if (contracts.length === 0) {
    tone = 'warning';
    headline = 'No checkable rules on this page';
    score = comps.length > 0 ? Math.max(0, 100 - (worst?.driftScore || 0)) : 0;
  } else if (blockedCount > 0) {
    tone = 'danger';
    headline = `${blockedCount} ${plural(blockedCount, 'ticket')} blocked`;
  } else if (driftCount > 0) {
    tone = 'warning';
    headline = `${driftCount} ${plural(driftCount, 'ticket')} drifted`;
  } else if (comps.length === 0) {
    tone = 'info';
    headline = `Ready · ${contracts.length} ${plural(contracts.length, 'rule')} compiled`;
  }

  // Header (~40px)
  const head = el('div', 'sg-byline-head');
  const left = el('div', 'sg-byline-left');
  left.append(gauge(score, tone, 'Spec health', 32));
  const txtCol = el('div', 'sg-header-text');
  txtCol.append(
    el('div', `sg-headline is-${tone}`, headline),
    el('div', 'sg-meta-sub', `${contracts.length} ${plural(contracts.length, 'rule')} · v${page.versionNumber ?? '?'}${comps.length > 0 ? ` · ${comps.length} ${plural(comps.length, 'ticket')}` : ''}`)
  );
  left.append(txtCol);

  const actions = el('div', 'sg-header-actions');
  const eye = el('span', 'sg-eye-badge');
  eye.setAttribute('title', 'Read-only — SpecGuard never edits Jira or Confluence');
  eye.append(icon('eye', { size: 15, label: 'Read-only' }));
  const copyBtn = el('button', 'sg-ico-btn');
  copyBtn.type = 'button';
  copyBtn.setAttribute('title', 'Copy SpecGuard Rovo check prompt');
  copyBtn.setAttribute('aria-label', 'Copy Rovo prompt');
  copyBtn.append(icon('copy', { size: 14 }));
  copyBtn.addEventListener('click', async () => {
    const promptText = `Check Confluence spec page ${page.id} ("${page.title}") against linked Jira issues using SpecGuard.`;
    try {
      await navigator.clipboard.writeText(promptText);
      showToast('Prompt copied');
    } catch {
      showToast('Copy blocked — select manually', 'warning');
      mountClipboardFallback(shell, 'Rovo prompt', promptText);
    }
  });
  actions.append(eye, copyBtn);
  head.append(left, actions);
  shell.append(head);

  // Segmented bar + legend (20px)
  if (contracts.length > 0) {
    const critN = contracts.filter((c) => c.severity === 'CRITICAL').length;
    const highN = contracts.filter((c) => c.severity === 'HIGH').length;
    const legendParts = [];
    if (critN) legendParts.push(`${critN} critical`);
    if (highN) legendParts.push(`${highN} high`);
    const otherN = contracts.length - critN - highN;
    if (otherN) legendParts.push(`${otherN} standard`);

    shell.append(
      buildSegmentedBar(
        contracts.map((c) => ({
          tone: c.severity === 'CRITICAL' ? 'danger' : (c.severity === 'HIGH' ? 'warning' : 'success'),
          title: ruleMeta(c).label,
        })),
        legendParts.join(' · ') || `${contracts.length} rules`,
        alignedCount === comps.length && comps.length > 0 ? `${alignedCount} aligned` : ''
      )
    );
  }

  // Compiled contracts compact list (up to 4x28px = 112px visible, scrollable if >4)
  if (contracts.length > 0) {
    const list = el('div', 'sg-byline-list');
    let expandedAll = false;
    const visibleLimit = 4;

    const drawRows = () => {
      list.replaceChildren();
      const slice = expandedAll ? contracts : contracts.slice(0, contracts.length > visibleLimit ? 3 : visibleLimit);
      for (const c of slice) {
        const meta = ruleMeta(c);
        const row = el('div', 'sg-byline-row');
        row.setAttribute('title', formatHumanSummary(c.summary));
        row.append(
          icon(meta.icon, { size: 14 }),
          el('span', 'sg-byline-row-label', meta.label),
          el('span', `sg-sev-dot is-${severityTone(c.severity)}`)
        );
        list.append(row);
      }
      if (!expandedAll && contracts.length > visibleLimit) {
        const moreBtn = el('button', 'sg-byline-row');
        moreBtn.type = 'button';
        moreBtn.style.border = 'none';
        moreBtn.style.background = 'transparent';
        moreBtn.style.cursor = 'pointer';
        moreBtn.style.color = 'var(--sg-info-fg)';
        moreBtn.style.fontWeight = '600';
        moreBtn.textContent = `+${contracts.length - 3} more rules`;
        moreBtn.addEventListener('click', () => {
          expandedAll = true;
          drawRows();
        });
        list.append(moreBtn);
      }
    };
    drawRows();
    shell.append(list);
  } else {
    shell.append(
      el('div', 'sg-helper-line', 'Write rules as: Webhook timeout MUST NOT exceed 5s.')
    );
  }

  // Footer (28px)
  const footer = el('div', 'sg-byline-footer');
  const fMain = el('div', 'sg-byline-footer-main');
  fMain.append(icon('chain', { size: 14 }));
  if (worst) {
    const statusLabel = worst.readinessStatus === 'BLOCKED' ? 'Blocked' : (worst.readinessStatus === 'REVIEW_DRIFT' ? 'Needs review' : 'Ready');
    fMain.append(
      createLinkElement(worst.issueKey, `/browse/${worst.issueKey}`, siteUrl, 'sg-chain-key'),
      el('span', null, `· ${statusLabel} · Drift ${worst.driftScore}`)
    );
    footer.append(fMain);
    if (comps.length > 1) {
      footer.append(buildLozenge(`+${comps.length - 1}`, 'info'));
    }
  } else {
    fMain.append(el('span', null, 'No Jira issues linked to this page yet.'));
    footer.append(fMain);
  }
  shell.append(footer);
  root.replaceChildren(shell);
}

function renderJiraView(root, initialData, context, showToast, onRescan) {
  document.documentElement.setAttribute('data-surface', 'issuePanel');
  document.body.setAttribute('data-surface', 'issuePanel');
  const siteUrl = context?.siteUrl || '';
  const issueKey = context?.extension?.issue?.key || initialData.report?.issueKey || 'ISSUE';

  const state = {
    data: initialData,
    activeTab: 'drift',
    specSourceOpen: false,
    specInputVal: '',
    rescanning: false,
    rescanError: null,
    sampleMode: false,
    driftFilter: 'ALL',
    patchFilter: 'ALL',
    patchText: '',
    activeSampleKind: null,
    patchChecking: false,
    patchError: null,
    patchResult: null,
  };

  function getActiveContracts() {
    if (state.sampleMode) return SAMPLE_CONTRACTS;
    return Array.isArray(state.data.compiledContracts) ? state.data.compiledContracts : [];
  }

  function getSpecs() {
    return Array.isArray(state.data.report?.specsAnalyzed) ? state.data.report.specsAnalyzed : [];
  }

  function flashButtonOk(btn, originalIconName) {
    btn.classList.add('is-ok');
    btn.replaceChildren(icon('check', { size: 15 }));
    setTimeout(() => {
      btn.classList.remove('is-ok');
      btn.replaceChildren(icon(originalIconName, { size: 15 }));
    }, 1200);
  }

  function paint() {
    const shell = el('div', 'sg-shell');
    shell.setAttribute('data-surface', 'issuePanel');

    const report = state.data.report || {};
    const contracts = getActiveContracts();
    const specs = getSpecs();
    const findings = Array.isArray(report.findings) ? report.findings : [];
    const unresolved = Array.isArray(state.data.blockerGraph?.unresolvedBlockers) ? state.data.blockerGraph.unresolvedBlockers : [];
    const needsSpecEmptyState = !state.sampleMode && specs.length === 0 && contracts.length === 0;

    const critCount = Number(report.findingCounts?.critical || 0);
    const blockerCount = unresolved.length;
    const healthScore = Math.max(0, 100 - (report.driftScore ?? 0));

    let tone = 'success';
    let headline = 'Ready';
    if (state.sampleMode) {
      tone = 'info';
      headline = `Sample · ${contracts.length} rules ready`;
    } else if (report.readinessStatus === 'BLOCKED') {
      tone = 'danger';
      if (critCount > 0 && blockerCount > 0) {
        headline = `Blocked · ${critCount} critical ${plural(critCount, 'issue')} (${blockerCount} ${plural(blockerCount, 'blocker')})`;
      } else if (blockerCount > 0) {
        headline = `Blocked · ${blockerCount} open ${plural(blockerCount, 'blocker')}`;
      } else {
        headline = `Blocked · ${critCount || 1} critical ${plural(critCount || 1, 'issue')}`;
      }
    } else if (report.readinessStatus === 'REVIEW_DRIFT') {
      tone = 'warning';
      headline = 'Needs review';
    }

    // Header (48px)
    const header = el('div', `sg-header is-${tone}`);
    const hLeft = el('div', 'sg-header-left');
    hLeft.append(gauge(state.sampleMode ? 100 : healthScore, tone, 'Alignment score', 36));
    const hText = el('div', 'sg-header-text');
    const titleRow = el('div', 'sg-header-title-row');
    titleRow.append(el('h3', `sg-headline is-${tone}`, headline));
    if (state.sampleMode) {
      titleRow.append(buildLozenge('Sample', 'info'));
      const exitSampleBtn = el('button', 'sg-link-btn', 'Exit sample');
      exitSampleBtn.type = 'button';
      exitSampleBtn.addEventListener('click', () => {
        state.sampleMode = false;
        state.patchResult = null;
        state.activeTab = 'drift';
        paint();
      });
      titleRow.append(exitSampleBtn);
    }
    const primarySpecTitle = state.sampleMode
      ? 'Sample Payments Webhook v2 Spec'
      : (specs[0]?.title || (specs.length === 0 ? 'No Confluence spec linked' : 'Spec linked'));
    const driftMeta = state.sampleMode ? '' : ` · Drift ${report.driftScore ?? 0}/100`;
    hText.append(
      titleRow,
      el('div', 'sg-meta-sub', `${issueKey} · ${primarySpecTitle}${driftMeta}`)
    );
    hLeft.append(hText);

    const hActions = el('div', 'sg-header-actions');
    const eyeBadge = el('span', 'sg-eye-badge');
    eyeBadge.setAttribute('title', 'Read-only — SpecGuard never edits Jira or Confluence');
    eyeBadge.append(icon('eye', { size: 15, label: 'Read-only' }));

    const scanBtn = el('button', 'sg-ico-btn');
    scanBtn.type = 'button';
    scanBtn.setAttribute('aria-label', 'Re-scan');
    scanBtn.setAttribute('title', 'Re-scan Jira issue & Confluence specs');
    scanBtn.disabled = state.rescanning;
    scanBtn.append(icon('refresh', { size: 15, className: state.rescanning ? 'sg-spin' : '' }));
    scanBtn.addEventListener('click', async () => {
      state.rescanning = true;
      state.rescanError = null;
      paint();
      try {
        const next = await onRescan(state.specInputVal.trim() || null);
        if (!next?.ok) {
          state.rescanError = next?.error || 'Unable to load Confluence spec.';
        } else {
          state.data = next;
          state.sampleMode = false;
          state.specSourceOpen = false;
          showToast('Scan updated');
        }
      } catch (err) {
        state.rescanError = err?.message || 'Unable to re-scan Jira issue.';
      } finally {
        state.rescanning = false;
        paint();
      }
    });

    const rovoBtn = el('button', 'sg-ico-btn');
    rovoBtn.type = 'button';
    rovoBtn.setAttribute('aria-label', 'Copy Rovo prompt');
    rovoBtn.setAttribute('title', 'Copy @SpecGuard Rovo prompt');
    rovoBtn.append(icon('sparkle', { size: 15 }));
    rovoBtn.addEventListener('click', async () => {
      const prompt = `@SpecGuard Audit ${issueKey} against its linked Confluence specification and check this diff via verify-patch-against-spec.`;
      try {
        await navigator.clipboard.writeText(prompt);
        flashButtonOk(rovoBtn, 'sparkle');
        showToast('Rovo prompt copied');
      } catch {
        showToast('Copy blocked — select text manually', 'warning');
        mountClipboardFallback(shell, 'Rovo prompt', prompt);
      }
    });

    const mcpBtn = el('button', 'sg-ico-btn');
    mcpBtn.type = 'button';
    mcpBtn.setAttribute('aria-label', 'Copy MCP call');
    mcpBtn.setAttribute('title', 'Copy Atlassian MCP verification prompt');
    mcpBtn.append(icon('copy', { size: 15 }));
    mcpBtn.addEventListener('click', async () => {
      const mcpText = `Run SpecGuard MCP (app ${FORGE_APP_ID}) tools compare-spec-drift and verify-patch-against-spec on ${issueKey} before merging.`;
      try {
        await navigator.clipboard.writeText(mcpText);
        flashButtonOk(mcpBtn, 'copy');
        showToast('MCP call copied');
      } catch {
        showToast('Copy blocked — select text manually', 'warning');
        mountClipboardFallback(shell, 'MCP prompt', mcpText);
      }
    });

    hActions.append(eyeBadge, scanBtn, rovoBtn, mcpBtn);
    header.append(hLeft, hActions);
    shell.append(header);

    // Inline error banner if Re-scan failed
    if (state.rescanError) {
      const errBanner = el('div', 'sg-inline-err');
      errBanner.append(icon('warn', { size: 15 }), el('span', null, state.rescanError));
      shell.append(errBanner);
    }

    // Spec Source Disclosure
    const sourceWrap = el('div', 'sg-source-wrap');
    const sourceToggle = el('button', 'sg-source-toggle');
    sourceToggle.type = 'button';
    sourceToggle.setAttribute('aria-expanded', state.specSourceOpen ? 'true' : 'false');
    const specLabel = specs.length > 0
      ? `Spec source: ${specs[0].title} (v${specs[0].versionNumber ?? '?'})`
      : 'Spec source: Auto-discover or paste Confluence URL';
    sourceToggle.append(el('span', null, specLabel), icon('chevron', { size: 14 }));
    sourceToggle.addEventListener('click', () => {
      state.specSourceOpen = !state.specSourceOpen;
      paint();
    });
    sourceWrap.append(sourceToggle);

    if (state.specSourceOpen) {
      const drawer = el('div', 'sg-source-drawer');
      if (specs.length > 0) {
        const list = el('div', 'sg-source-list');
        for (const s of specs) {
          const item = el('div', 'sg-source-item');
          item.append(
            icon('docMissing', { size: 14 }),
            createLinkElement(`${s.title} (v${s.versionNumber ?? '?'})`, s.url || `/wiki/pages/${s.id}`, siteUrl),
            buildLozenge(s.discoveryMode === 'CQL_FALLBACK' ? 'Search match' : 'Linked', s.discoveryMode === 'CQL_FALLBACK' ? 'warning' : 'info')
          );
          list.append(item);
        }
        drawer.append(list);
      }

      const form = el('form', 'sg-source-form');
      const input = el('input', 'sg-input');
      input.type = 'text';
      input.placeholder = 'Paste Confluence page URL or numeric ID (e.g. 3342337)';
      input.value = state.specInputVal;
      input.setAttribute('aria-label', 'Confluence Page URL or ID');
      input.addEventListener('input', () => {
        state.specInputVal = input.value;
      });
      const applyBtn = el('button', 'sg-btn', 'Load spec');
      applyBtn.type = 'submit';
      applyBtn.disabled = state.rescanning;
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        state.rescanning = true;
        state.rescanError = null;
        paint();
        try {
          const next = await onRescan(state.specInputVal.trim() || null);
          if (!next?.ok) {
            state.rescanError = next?.error || 'Could not load that Confluence page.';
          } else {
            state.data = next;
            state.sampleMode = false;
            showToast('Spec loaded');
          }
        } catch (err) {
          state.rescanError = err?.message || 'Could not load that Confluence page.';
        } finally {
          state.rescanning = false;
          paint();
        }
      });
      form.append(input, applyBtn);
      drawer.append(form);
      sourceWrap.append(drawer);
    }
    shell.append(sourceWrap);

    // ADS Underline Tabs with arrow-key navigation
    const tabsBar = el('div', 'sg-tabs');
    tabsBar.setAttribute('role', 'tablist');
    const makeTab = (id, labelText, badgeCount) => {
      const btn = el('button', 'sg-tab');
      btn.type = 'button';
      btn.id = `tab-${id}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-controls', `panel-${id}`);
      const selected = state.activeTab === id;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      btn.tabIndex = selected ? 0 : -1;
      btn.append(el('span', null, labelText));
      if (badgeCount !== undefined) btn.append(el('span', 'sg-tab-badge', String(badgeCount)));
      btn.addEventListener('click', () => {
        state.activeTab = id;
        paint();
      });
      btn.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
          ev.preventDefault();
          state.activeTab = state.activeTab === 'drift' ? 'gate' : 'drift';
          paint();
          document.getElementById(`tab-${state.activeTab}`)?.focus();
        }
      });
      return btn;
    };
    tabsBar.append(
      makeTab('drift', 'Drift', findings.length > 0 ? findings.length : undefined),
      makeTab('gate', 'Patch gate', contracts.length)
    );
    shell.append(tabsBar);

    const activateTab = (tabId) => {
      state.activeTab = tabId;
      paint();
    };

    // Panel Content
    if (state.activeTab === 'drift') {
      const panel = el('div', 'sg-panel');
      panel.id = 'panel-drift';
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', 'tab-drift');

      if (needsSpecEmptyState) {
        const empty = el('div', 'sg-empty');
        const circle = el('div', 'sg-empty-circle');
        circle.append(icon('unlink', { size: 20 }));
        empty.append(
          circle,
          el('strong', null, 'No spec linked yet'),
          el('div', 'sg-helper-line', 'Link a Confluence page to this issue, or try SpecGuard with a sample payments spec.')
        );
        const actionsRow = el('div', 'sg-empty-actions');
        const tryBtn = el('button', 'sg-btn is-primary');
        tryBtn.type = 'button';
        tryBtn.append(icon('sparkle', { size: 15 }), el('span', null, 'Try sample spec'));
        tryBtn.addEventListener('click', () => {
          state.sampleMode = true;
          state.activeTab = 'gate';
          showToast('Sample payments spec loaded');
          paint();
        });
        const linkBtn = el('button', 'sg-btn', 'Link a page');
        linkBtn.type = 'button';
        linkBtn.addEventListener('click', () => {
          state.specSourceOpen = true;
          paint();
        });
        actionsRow.append(tryBtn, linkBtn);
        empty.append(actionsRow);
        panel.append(empty);
      }

      // Compiled Contracts list
      if (contracts.length > 0) {
        const secHead = el('div', 'sg-section-head');
        secHead.append(el('h4', 'sg-section-title', `Compiled spec rules (${contracts.length})`));
        panel.append(secHead);

        panel.append(
          buildSegmentedBar(
            contracts.map((c) => ({
              tone: c.severity === 'CRITICAL' ? 'danger' : (c.severity === 'HIGH' ? 'warning' : 'success'),
              title: ruleMeta(c).label,
            })),
            `${contracts.length} executable rules compiled`,
            state.sampleMode ? 'Sample spec' : (specs[0]?.title || '')
          )
        );

        const ruleList = el('div', 'sg-list');
        for (const c of contracts) {
          const meta = ruleMeta(c);
          const row = el('div', 'sg-rule-row');
          let open = false;
          const rowBtn = el('button', 'sg-rule-btn');
          rowBtn.type = 'button';
          rowBtn.setAttribute('title', formatHumanSummary(c.summary));
          rowBtn.append(
            icon(meta.icon, { size: 15 }),
            el('span', 'sg-rule-label', meta.label),
            el('span', 'sg-pill', meta.pill),
            el('span', `sg-sev-dot is-${severityTone(c.severity)}`)
          );
          const detail = el('div', 'sg-rule-detail sg-hidden', `${formatHumanSummary(c.summary)} (${c.specSection || 'Specification'})`);
          rowBtn.addEventListener('click', () => {
            open = !open;
            detail.classList.toggle('sg-hidden', !open);
          });
          row.append(rowBtn, detail);
          ruleList.append(row);
        }
        panel.append(ruleList);
      }

      // Spec Drift Findings
      if (findings.length > 0) {
        const fHead = el('div', 'sg-section-head');
        fHead.append(el('h4', 'sg-section-title', `Spec vs. ticket evidence (${findings.length})`));
        panel.append(fHead);

        const chips = renderSeverityChips(findings, state.driftFilter, (nextFilter) => {
          state.driftFilter = nextFilter;
          paint();
        });
        if (chips) panel.append(chips);

        const cards = el('div', 'sg-cards');
        const filtered = state.driftFilter === 'ALL'
          ? findings
          : findings.filter((f) => String(f.severity || '').toUpperCase() === state.driftFilter);

        filtered.forEach((f, idx) => {
          const meta = ruleMeta({ id: f.id, summary: f.title });
          const card = el('div', 'sg-card');
          card.setAttribute('data-severity', String(f.severity || 'MEDIUM').toUpperCase());
          let isOpen = idx === 0;

          const headBtn = el('button', 'sg-card-head');
          headBtn.type = 'button';
          headBtn.append(
            icon(meta.icon, { size: 15 }),
            el('h4', 'sg-card-title', meta.label),
            buildLozenge(humanize(f.severity), severityTone(f.severity)),
            icon('chevron', { size: 14 })
          );

          const body = el('div', `sg-card-body${isOpen ? '' : ' sg-hidden'}`);
          if (f.detail) body.append(el('div', 'sg-helper-line', f.detail));

          if (f.specQuote || f.issueQuote) {
            const cmp = el('div', 'sg-compare-grid');
            if (f.specQuote) {
              const sBox = el('div', 'sg-quote-box');
              sBox.append(el('div', 'sg-quote-label', 'Spec says'), el('div', 'sg-quote-text', f.specQuote));
              cmp.append(sBox);
            }
            if (f.issueQuote) {
              const iBox = el('div', 'sg-quote-box');
              iBox.append(el('div', 'sg-quote-label', 'Ticket says'), el('div', 'sg-quote-text', f.issueQuote));
              cmp.append(iBox);
            }
            body.append(cmp);
          }
          if (f.citation) body.append(el('div', 'sg-cite-row', `Source: ${f.citation}`));

          headBtn.addEventListener('click', () => {
            isOpen = !isOpen;
            body.classList.toggle('sg-hidden', !isOpen);
          });
          card.append(headBtn, body);
          cards.append(card);
        });
        panel.append(cards);
      }

      // Blocker Chain
      if (unresolved.length > 0) {
        const bHead = el('div', 'sg-section-head');
        bHead.append(el('h4', 'sg-section-title', `Upstream blocker chain (${unresolved.length})`));
        panel.append(bHead);

        const chainList = el('div', 'sg-chain-list');
        for (const b of unresolved) {
          const item = el('div', 'sg-chain-item');
          item.style.setProperty('--depth', String(Math.max(1, Math.min(3, b.depth || 1))));
          const main = el('div', 'sg-chain-main');
          main.append(
            icon('chain', { size: 14 }),
            createLinkElement(b.key, `/browse/${b.key}`, siteUrl, 'sg-chain-key'),
            el('span', 'sg-chain-summary', b.summary || '')
          );
          const meta = el('div', 'sg-chain-meta');
          meta.append(buildLozenge(b.status || 'Open', severityTone(b.statusCategory === 'done' ? 'READY' : 'MEDIUM')));
          if (b.stalledDays > 0) {
            const cSpan = el('span', 'sg-chain-meta');
            cSpan.append(icon('clock', { size: 13 }), el('span', null, `Stalled ${b.stalledDays} ${plural(b.stalledDays, 'day')}`));
            meta.append(cSpan);
          } else if (b.assignee === 'Unassigned') {
            meta.append(el('span', null, 'Unassigned'));
          } else if (b.assignee) {
            meta.append(el('span', null, b.assignee));
          }
          item.append(main, meta);
          chainList.append(item);
        }
        panel.append(chainList);
      }

      shell.append(panel);
    } else {
      // Tab 2: Patch gate
      const panel = el('div', 'sg-panel');
      panel.id = 'panel-gate';
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', 'tab-gate');

      const toolbar = el('div', 'sg-gate-toolbar');
      const helper = el(
        'div',
        'sg-helper-line',
        contracts.length > 0
          ? `Paste a git diff — checked against ${contracts.length} ${plural(contracts.length, 'rule')} from ${primarySpecTitle}`
          : 'No rules compiled yet — load a Confluence spec or click Try sample spec'
      );

      const segControl = el('div', 'sg-seg-control');
      segControl.append(el('span', 'sg-seg-label', 'Sample:'));
      const failSampleBtn = el('button', `sg-seg-btn${state.activeSampleKind === 'fail' ? ' is-active' : ''}`, 'Failing');
      failSampleBtn.type = 'button';
      const fixSampleBtn = el('button', `sg-seg-btn${state.activeSampleKind === 'fix' ? ' is-active' : ''}`, 'Fixed');
      fixSampleBtn.type = 'button';

      const textarea = el('textarea', 'sg-textarea');
      textarea.placeholder = 'Paste a unified git diff or code snippet (e.g. diff --git a/src/routes/status.js ...).';
      textarea.setAttribute('aria-label', 'Code snippet or unified git diff');
      textarea.value = state.patchText;
      textarea.addEventListener('input', () => {
        state.patchText = textarea.value;
        state.activeSampleKind = null;
      });

      failSampleBtn.addEventListener('click', () => {
        state.patchText = SAMPLE_FAILING_DIFF;
        state.activeSampleKind = 'fail';
        paint();
      });
      fixSampleBtn.addEventListener('click', () => {
        state.patchText = SAMPLE_FIXED_DIFF;
        state.activeSampleKind = 'fix';
        paint();
      });
      segControl.append(failSampleBtn, fixSampleBtn);
      toolbar.append(helper, segControl);
      panel.append(toolbar, textarea);

      const runRow = el('div', 'sg-empty-actions');
      runRow.style.justifyContent = 'flex-start';
      const checkBtn = el('button', 'sg-btn is-primary');
      checkBtn.type = 'button';
      checkBtn.disabled = state.patchChecking;
      if (state.patchChecking) {
        checkBtn.append(icon('refresh', { size: 15, className: 'sg-spin' }), el('span', null, 'Checking…'));
      } else {
        checkBtn.append(icon('sparkle', { size: 15 }), el('span', null, 'Check patch'));
      }
      checkBtn.addEventListener('click', async () => {
        if (!state.patchText.trim()) {
          state.patchError = 'Paste a git diff or load a sample before checking.';
          paint();
          return;
        }
        state.patchChecking = true;
        state.patchError = null;
        paint();
        try {
          if (state.sampleMode) {
            state.patchResult = evaluateSampleSandbox(issueKey, state.patchText);
          } else {
            const res = await invoke('verifyPatch', {
              issueKey,
              confluencePageId: state.specInputVal.trim() || undefined,
              codeSnippetOrDiff: state.patchText,
            });
            if (!res?.ok || !res.verification) {
              state.patchError = res?.error || 'Unable to verify patch.';
            } else {
              state.patchResult = res.verification;
            }
          }
        } catch (err) {
          state.patchError = err?.message || 'Unable to verify patch.';
        } finally {
          state.patchChecking = false;
          paint();
        }
      });
      runRow.append(checkBtn);
      if (contracts.length === 0 && !state.sampleMode) {
        const sandboxBtn = el('button', 'sg-btn', 'Try sample spec');
        sandboxBtn.type = 'button';
        sandboxBtn.addEventListener('click', () => {
          state.sampleMode = true;
          showToast('Sample rules activated');
          paint();
        });
        runRow.append(sandboxBtn);
      }
      panel.append(runRow);

      if (state.patchError) {
        const err = el('div', 'sg-inline-err');
        err.append(icon('warn', { size: 15 }), el('span', null, state.patchError));
        panel.append(err);
      }

      if (state.patchResult) {
        const v = state.patchResult;
        const violations = Array.isArray(v.codeViolations) ? v.codeViolations : [];
        const passed = Array.isArray(v.passedContracts) ? v.passedContracts : [];
        const allC = Array.isArray(v.compiledContracts) ? v.compiledContracts : [];
        const vMeta = VERDICT_UI[v.shipVerdict] || VERDICT_UI.WARN_REVIEW_DRIFT;
        const countForHeadline = v.shipVerdict === 'APPROVE_TO_SHIP' ? allC.length : violations.length;

        const strip = el('div', `sg-verdict-strip is-${vMeta.tone}`);
        strip.append(gauge(v.codeComplianceScore ?? 0, vMeta.tone, 'Compliance score', 40));
        const vText = el('div', 'sg-header-text');
        const vTitleRow = el('div', 'sg-header-title-row');
        vTitleRow.append(
          icon(vMeta.icon, { size: 15 }),
          el('strong', `sg-headline is-${vMeta.tone}`, vMeta.title(countForHeadline, Boolean(v.truncated)))
        );
        if (v.shipVerdict === 'APPROVE_TO_SHIP' && (v.hasUnresolvedBlockers || v.specDriftScore > 0)) {
          vTitleRow.append(buildLozenge('Issue still blocked', 'warning'));
        }
        vText.append(
          vTitleRow,
          el('div', 'sg-meta-sub', `${v.analyzedLinesCount || 0} ${plural(v.analyzedLinesCount || 0, 'line')} scanned · ${passed.length}/${allC.length} ${plural(allC.length, 'rule')} pass`)
        );
        strip.append(vText);
        panel.append(strip);

        // Segmented pass bar
        if (allC.length > 0) {
          const violatedIds = new Set(violations.map((x) => x.contractId));
          panel.append(
            buildSegmentedBar(
              allC.map((c) => ({
                tone: violatedIds.has(c.id) ? 'fail' : 'pass',
                title: ruleMeta(c).label,
              })),
              `${passed.length} of ${allC.length} rules pass`,
              v.deletionOnly ? 'Deletion-only diff' : (v.truncated ? 'Patch truncated at 64KB' : '')
            )
          );
        }

        // Secondary truncation warning & ticket readiness caveat bars
        if (v.truncationWarning) {
          const tWarn = el('div', 'sg-caveat-bar');
          tWarn.append(icon('warn', { size: 15 }), el('span', null, v.truncationWarning));
          panel.append(tWarn);
        }
        if (v.shipVerdict === 'APPROVE_TO_SHIP' && (v.hasUnresolvedBlockers || v.specDriftScore > 0)) {
          const caveat = el('div', 'sg-caveat-bar');
          const bCount = (v.unresolvedBlockers || []).length;
          caveat.append(
            icon('warn', { size: 15 }),
            el('span', null, `Code is clean, but ${v.issueKey} still has ${bCount > 0 ? `${bCount} open ${plural(bCount, 'blocker')}` : `${v.specDriftScore}/100 ticket drift`}.`)
          );
          const link = el('button', 'sg-link-btn', 'View drift →');
          link.type = 'button';
          link.addEventListener('click', () => activateTab('drift'));
          caveat.append(link);
          panel.append(caveat);
        }

        // Violations with diff gutter
        if (violations.length > 0) {
          const chips = renderSeverityChips(violations, state.patchFilter, (nextF) => {
            state.patchFilter = nextF;
            paint();
          });
          if (chips) panel.append(chips);

          const cards = el('div', 'sg-cards');
          const filteredV = state.patchFilter === 'ALL'
            ? violations
            : violations.filter((viol) => String(viol.severity || '').toUpperCase() === state.patchFilter);

          filteredV.forEach((viol, idx) => {
            const parentContract = allC.find((c) => c.id === viol.contractId);
            const meta = ruleMeta(viol);
            let violTitle = meta.label;
            if (viol.ruleType === 'NUMERIC_CEILING') {
              const noun = parentContract?.domainKind === 'TIMEOUT_MS'
                ? 'timeout'
                : (parentContract?.domainKind === 'PAYLOAD_BYTES' ? 'payload' : 'limit');
              violTitle = `Exceeds ${noun}${parentContract?.thresholdRaw ? ` (${parentContract.thresholdRaw})` : ''}`;
            } else if (viol.ruleType === 'NUMERIC_FLOOR') {
              violTitle = `Below minimum${parentContract?.thresholdRaw ? ` (${parentContract.thresholdRaw})` : ''}`;
            }
            const card = el('div', 'sg-card');
            card.setAttribute('data-severity', String(viol.severity || 'HIGH').toUpperCase());
            let isOpen = idx === 0;

            const headBtn = el('button', 'sg-card-head');
            headBtn.type = 'button';
            headBtn.append(
              icon(meta.icon, { size: 15 }),
              el('h4', 'sg-card-title', violTitle),
              buildLozenge(humanize(viol.severity), severityTone(viol.severity)),
              el('span', 'sg-card-loc', `${viol.diffFile}:${viol.diffLine}`),
              icon('chevron', { size: 14 })
            );

            const body = el('div', `sg-card-body${isOpen ? '' : ' sg-hidden'}`);
            if (viol.mismatchDetail) body.append(el('div', 'sg-helper-line', String(viol.mismatchDetail).replace(/`/g, '')));

            const dRows = diffWindow(state.patchText, viol.diffLine, 2);
            const diffBlock = el('div', 'sg-diff-block');
            if (dRows.length > 0) {
              for (const row of dRows) {
                const rEl = el('div', `sg-diff-row is-${row.cls}${row.breach ? ' is-breach' : ''}`);
                rEl.append(
                  el('span', 'sg-gutter', row.no === '' ? '' : String(row.no)),
                  el('span', 'sg-mark', row.mark),
                  el('code', null, row.code)
                );
                diffBlock.append(rEl);
              }
            } else {
              const rEl = el('div', 'sg-diff-row is-breach');
              rEl.append(
                el('span', 'sg-gutter', String(viol.diffLine || '')),
                el('span', 'sg-mark', '+'),
                el('code', null, viol.codeLine || '')
              );
              diffBlock.append(rEl);
            }
            body.append(diffBlock);

            if (viol.specQuote) {
              const sq = el('div', 'sg-quote-box');
              sq.append(
                el('div', 'sg-quote-label', `Spec says (${viol.specTitle || 'Confluence'})`),
                el('div', 'sg-quote-text', viol.specQuote)
              );
              body.append(sq);
            }

            if (viol.suggestedFix) {
              const fixRow = el('div', 'sg-fix-row');
              const checkIco = icon('check', { size: 14 });
              checkIco.style.color = 'var(--sg-ok-ic)';
              const copyFixBtn = el('button', 'sg-ico-btn');
              copyFixBtn.type = 'button';
              copyFixBtn.setAttribute('aria-label', 'Copy fix suggestion');
              copyFixBtn.setAttribute('title', 'Copy suggested fix');
              copyFixBtn.append(icon('copy', { size: 13 }));
              copyFixBtn.addEventListener('click', async () => {
                try {
                  await navigator.clipboard.writeText(viol.suggestedFix);
                  flashButtonOk(copyFixBtn, 'copy');
                  showToast('Suggested fix copied');
                } catch {
                  showToast('Copy blocked — select text manually', 'warning');
                  mountClipboardFallback(shell, 'Suggested fix', viol.suggestedFix);
                }
              });
              fixRow.append(checkIco, el('span', 'sg-fix-text', `Fix: ${viol.suggestedFix}`), copyFixBtn);
              body.append(fixRow);
            }

            headBtn.addEventListener('click', () => {
              isOpen = !isOpen;
              body.classList.toggle('sg-hidden', !isOpen);
            });
            card.append(headBtn, body);
            cards.append(card);
          });
          panel.append(cards);
        }

        // Passed rules collapsed summary
        if (passed.length > 0) {
          const det = el('details', 'sg-passed-details');
          const sum = el('summary', 'sg-passed-summary');
          sum.append(icon('check', { size: 14 }), el('span', null, `${passed.length} ${plural(passed.length, 'rule')} passed`));
          det.append(sum);
          const pList = el('div', 'sg-list');
          pList.style.marginTop = '8px';
          for (const c of passed) {
            const meta = ruleMeta(c);
            const row = el('div', 'sg-rule-btn');
            row.append(icon(meta.icon, { size: 14 }), el('span', 'sg-rule-label', meta.label), el('span', 'sg-pill is-success', meta.pill));
            pList.append(row);
          }
          det.append(pList);
          panel.append(det);
        }
      }

      shell.append(panel);
    }

    root.replaceChildren(shell);
  }

  paint();
}

async function boot() {
  const root = document.getElementById('app');
  if (!root) return;
  const showToast = createToastController();

  try {
    const context = await view.getContext();
    const extType = context?.extension?.type || '';
    const isConfluence = extType.includes('confluence') || Boolean(context?.extension?.content?.id && !context?.extension?.issue?.key);

    if (isConfluence) {
      const data = await invoke('analyzeConfluenceSpec', {
        pageId: context?.extension?.content?.id,
      });
      if (!data?.ok) {
        const errBox = el('div', 'sg-shell');
        errBox.append(el('div', 'sg-inline-err', data?.error || 'Could not inspect Confluence page.'));
        root.replaceChildren(errBox);
        return;
      }
      renderConfluenceBylineView(root, data, context?.siteUrl || '', showToast);
      return;
    }

    const issueKey = context?.extension?.issue?.key;
    const data = await invoke('analyzeIssue', { issueKey });
    if (!data?.ok) {
      const errBox = el('div', 'sg-shell');
      errBox.append(el('div', 'sg-inline-err', data?.error || 'Could not analyze Jira issue.'));
      root.replaceChildren(errBox);
      return;
    }

    const onRescan = (pageInput) => invoke('analyzeIssue', {
      issueKey,
      confluencePageId: pageInput || undefined,
    });
    renderJiraView(root, data, context, showToast, onRescan);
  } catch (err) {
    const errShell = el('div', 'sg-shell');
    const msg = el('div', 'sg-inline-err', err?.message || 'Unable to load SpecGuard panel.');
    const retry = el('button', 'sg-btn', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', () => boot());
    errShell.append(msg, retry);
    root.replaceChildren(errShell);
  }
}

boot();
