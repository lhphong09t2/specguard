/**
 * Deterministic extractors converting Jira ADF, Confluence Storage XHTML, and
 * comment bodies into structured engineering clauses, constraints, and numeric thresholds.
 * Pure, dependency-free, and strictly read-only.
 */

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have', 'how', 'in', 'into', 'is',
  'it', 'its', 'may', 'might', 'of', 'on', 'or', 'our', 'that', 'the', 'their', 'then',
  'there', 'these', 'this', 'those', 'to', 'use', 'using', 'via', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'while', 'who', 'will', 'with', 'within', 'would',
]);

const CONCEPT_SYNONYMS = {
  endpoint: 'api',
  endpoints: 'api',
  route: 'api',
  routes: 'api',
  handler: 'api',
  outbound: 'external',
  egress: 'external',
  latency: 'timeout',
  deadline: 'timeout',
  cap: 'limit',
  caps: 'limit',
  quota: 'limit',
  max: 'limit',
  maximum: 'limit',
  ceiling: 'limit',
  readonly: 'readonly',
  'read-only': 'readonly',
  unauthenticated: 'noauth',
  signature: 'hmac',
  verify: 'validate',
};

const NEGATION_RE = /\b(must\s+not|shall\s+not|do\s+not|don't|never|cannot|can't|prohibit(?:ed)?|forbid(?:den)?|disallow(?:ed)?|block(?:ed|ing)?|read[- ]?only|no\s+external|zero\s+egress|without|disable(?:d)?|reject(?:ed|s)?|exclude(?:d|s)?)\b/i;
const REQUIREMENT_RE = /\b(must|shall|should|require(?:d|s)?|enforce(?:d|s)?|ensure(?:d|s)?|always|mandatory|acceptance\s+criteria|verify|validate|bound(?:ed)?|cap(?:ped)?|limit(?:ed)?|at\s+most|at\s+least)\b/i;
const ALLOW_MUTATION_RE = /\b(allow(?:ed|s)?|enable(?:d|s)?|write|mutate|post|put|patch|delete|modify|update\s+directly|send\s+external|egress|auto[- ]?publish|skip|bypass|unauthenticated)\b/i;

export function normalizeSpace(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function decodeHtmlEntities(input) {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    '#39': "'",
    nbsp: ' ',
    ndash: '-',
    mdash: '-',
  };
  return String(input || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, (full, ent) => {
    const low = ent.toLowerCase();
    if (named[low]) return named[low];
    if (low.startsWith('#x')) {
      const cp = Number.parseInt(low.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    }
    if (low.startsWith('#')) {
      const cp = Number.parseInt(low.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    }
    return full;
  });
}

function stemToken(token) {
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

export function tokenizeConcept(text) {
  const preNormalized = String(text || '').toLowerCase().replace(/read[- ]only/g, 'readonly');
  const raw = preNormalized
    .replace(/[^a-z0-9_/-]+/g, ' ')
    .split(/[\s/_-]+/)
    .map((t) => {
      const clean = t.trim();
      const mapped = CONCEPT_SYNONYMS[clean] || clean;
      return CONCEPT_SYNONYMS[stemToken(mapped)] || stemToken(mapped);
    })
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return Array.from(new Set(raw));
}

function extractInlineAdfText(node, linksOut = []) {
  if (!node || typeof node !== 'object') return '';
  switch (node.type) {
    case 'text':
      return String(node.text || '');
    case 'hardBreak':
      return ' ';
    case 'emoji':
      return String(node.attrs?.shortName || node.attrs?.text || '');
    case 'mention':
      return String(node.attrs?.text || '@user');
    case 'date':
      return String(node.attrs?.timestamp || '');
    case 'status':
      return `[${String(node.attrs?.text || 'STATUS')}]`;
    case 'inlineCard':
    case 'blockCard': {
      const url = node.attrs?.url ? String(node.attrs.url) : '';
      if (url) linksOut.push(url);
      return url ? ` ${url} ` : '';
    }
    default: {
      if (Array.isArray(node.marks)) {
        for (const m of node.marks) {
          if (m?.type === 'link' && m.attrs?.href) linksOut.push(String(m.attrs.href));
        }
      }
      if (!Array.isArray(node.content)) return '';
      return node.content.map((child) => extractInlineAdfText(child, linksOut)).join('');
    }
  }
}

/**
 * Parses Jira/Confluence ADF document into clean lines and structured clauses.
 */
export function parseAdfDocument(adf) {
  if (!adf) return { text: '', clauses: [], links: [] };
  if (typeof adf === 'string') return parsePlainText(adf);

  const links = [];
  const clauses = [];
  const textParts = [];
  let currentSection = 'Overview';

  function walkBlock(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'heading') {
      const headingText = normalizeSpace(extractInlineAdfText(node, links));
      if (headingText) {
        currentSection = headingText;
        textParts.push(`## ${headingText}`);
      }
      return;
    }
    if (node.type === 'paragraph' || node.type === 'blockquote') {
      const txt = normalizeSpace(extractInlineAdfText(node, links));
      if (txt) {
        textParts.push(txt);
        splitSentences(txt).forEach((s) => clauses.push({ section: currentSection, kind: 'paragraph', text: s }));
      }
      return;
    }
    if (node.type === 'taskItem' || node.type === 'listItem') {
      const parts = [];
      for (const child of node.content || []) {
        if (child.type === 'paragraph') {
          const line = normalizeSpace(extractInlineAdfText(child, links));
          if (line) parts.push(line);
        } else {
          walkBlock(child);
        }
      }
      const combined = normalizeSpace(parts.join(' '));
      if (combined) {
        const prefix = node.type === 'taskItem' && node.attrs?.state === 'DONE' ? '[x]' : '-';
        textParts.push(`${prefix} ${combined}`);
        clauses.push({ section: currentSection, kind: 'list_item', text: combined });
      }
      return;
    }
    if (node.type === 'codeBlock') {
      const code = normalizeSpace(extractInlineAdfText(node, links));
      if (code) {
        textParts.push(`\`${code.slice(0, 240)}\``);
        clauses.push({ section: currentSection, kind: 'code', text: code.slice(0, 320) });
      }
      return;
    }
    if (node.type === 'table') {
      for (const row of node.content || []) {
        const cells = [];
        for (const cell of row.content || []) {
          const cText = normalizeSpace(extractInlineAdfText(cell, links));
          if (cText) cells.push(cText);
        }
        const rowText = cells.join(' | ');
        if (rowText) {
          textParts.push(rowText);
          clauses.push({ section: currentSection, kind: 'table_row', text: rowText });
        }
      }
      return;
    }
    if (node.type === 'inlineCard' || node.type === 'blockCard') {
      const txt = normalizeSpace(extractInlineAdfText(node, links));
      if (txt) textParts.push(txt);
      return;
    }
    for (const child of node.content || []) {
      walkBlock(child);
    }
  }

  walkBlock(adf);
  return {
    text: textParts.join('\n'),
    clauses,
    links: Array.from(new Set(links)),
  };
}

/**
 * Parses Confluence Storage XHTML safely without evaluating scripts or executing HTML.
 */
export function parseStorageXhtml(xhtml) {
  const raw = String(xhtml || '');
  if (!raw.trim()) return { text: '', clauses: [], links: [] };

  const links = [];
  for (const m of raw.matchAll(/href=["']([^"']+)["']/gi)) {
    links.push(decodeHtmlEntities(m[1]));
  }
  for (const m of raw.matchAll(/ri:content-title=["']([^"']+)["']/gi)) {
    links.push(`confluence-title:${decodeHtmlEntities(m[1])}`);
  }

  let clean = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<ac:parameter[^>]*ac:name=["']title["'][^>]*>([\s\S]*?)<\/ac:parameter>/gi, '\n### $1\n')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, '\n## $2\n')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1\n')
    .replace(/<ac:task-body[^>]*>([\s\S]*?)<\/ac:task-body>/gi, '\n- $1\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|blockquote|ac:rich-text-body)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  clean = decodeHtmlEntities(clean);
  const lines = clean
    .split(/\n+/)
    .map((line) => line.replace(/^\|+\s*/, '').replace(/\s+\|\s*$/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const clauses = [];
  let currentSection = 'Specification';
  for (const line of lines) {
    if (line.startsWith('## ')) {
      currentSection = line.slice(3).trim() || currentSection;
      continue;
    }
    if (line.startsWith('### ')) {
      currentSection = line.slice(4).trim() || currentSection;
      continue;
    }
    if (line.startsWith('- ')) {
      const body = line.slice(2).trim();
      if (body) clauses.push({ section: currentSection, kind: 'list_item', text: body });
      continue;
    }
    for (const s of splitSentences(line)) {
      clauses.push({ section: currentSection, kind: 'paragraph', text: s });
    }
  }

  return {
    text: lines.join('\n'),
    clauses,
    links: Array.from(new Set(links)),
  };
}

export function parsePlainText(text) {
  const raw = String(text || '');
  const links = Array.from(new Set(raw.match(/https?:\/\/[^\s)>\]"']+/g) || []));
  const lines = raw.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean);
  const clauses = [];
  let currentSection = 'Overview';
  for (const line of lines) {
    const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch) {
      currentSection = headingMatch[1].trim();
      continue;
    }
    const bulletMatch = line.match(/^(?:[-*]|\[\s?[xX]?\s?\]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      clauses.push({ section: currentSection, kind: 'list_item', text: bulletMatch[1].trim() });
      continue;
    }
    for (const s of splitSentences(line)) {
      clauses.push({ section: currentSection, kind: 'paragraph', text: s });
    }
  }
  return { text: lines.join('\n'), clauses, links };
}

export function splitSentences(text) {
  const normalized = normalizeSpace(text);
  if (!normalized) return [];
  const rawParts = normalized.split(/(?<=[.!?])\s+(?=[A-Z0-9`"-])/);
  return rawParts.map((p) => p.trim()).filter((p) => p.length >= 6);
}

/**
 * Extracts normalized numeric thresholds and units (e.g. `<= 100`, `10s`, `256 KB`, `0`).
 */
export function extractNumericClaims(text) {
  const claims = [];
  const src = String(text || '');
  const re = /(?:(<=|>=|<|>|max(?:imum)?|min(?:imum)?|at\s+most|at\s+least|within|up\s+to|zero)\s+)?(\d+(?:\.\d+)?)\s*(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|min|m|hours?|hrs?|h|days?|d|kb|mb|gb|percent|%|items?|requests?|issues?|pages?|retries|users?)?(?=\b|[^a-zA-Z])/gi;

  for (const m of src.matchAll(re)) {
    const rawNum = m[2];
    const unitRaw = (m[3] || '').toLowerCase();
    // Skip bare Jira issue key numbers like SEC-12 or years like 2026 without context
    const idx = m.index ?? 0;
    const before = src.slice(Math.max(0, idx - 6), idx);
    if (/[A-Z0-9_-]-$/.test(before)) continue;
    const val = Number.parseFloat(rawNum);
    if (!Number.isFinite(val)) continue;
    if (!unitRaw && (val === 2025 || val === 2026 || val === 2027) && !m[1]) continue;
    if (!m[1] && !unitRaw && val <= 1) continue;

    let unit = unitRaw;
    let unitGroup = unitRaw;
    let normalizedValue = val;

    if (/^(ms|msecs?|milliseconds?)$/.test(unit)) {
      unit = 'ms';
      unitGroup = 'time';
      normalizedValue = val;
    } else if (/^(s|secs?|seconds?)$/.test(unit)) {
      unit = 's';
      unitGroup = 'time';
      normalizedValue = val * 1000;
    } else if (/^(m|min|mins|minutes?)$/.test(unit)) {
      unit = 'min';
      unitGroup = 'time';
      normalizedValue = val * 60000;
    } else if (/^(h|hr|hrs|hours?)$/.test(unit)) {
      unit = 'h';
      unitGroup = 'time';
      normalizedValue = val * 3600000;
    } else if (/^(d|day|days)$/.test(unit)) {
      unit = 'day';
      unitGroup = 'time';
      normalizedValue = val * 86400000;
    } else if (unit === 'kb') {
      unit = 'kb';
      unitGroup = 'size';
      normalizedValue = val;
    } else if (unit === 'mb') {
      unit = 'mb';
      unitGroup = 'size';
      normalizedValue = val * 1024;
    } else if (unit === 'gb') {
      unit = 'gb';
      unitGroup = 'size';
      normalizedValue = val * 1024 * 1024;
    } else if (unit === 'percent' || unit === '%') {
      unit = '%';
      unitGroup = '%';
    } else if (unit.endsWith('s') && unit.length > 3 && unit !== 'items') {
      unit = unit.slice(0, -1);
      unitGroup = unit;
    } else if (unit === 'items') {
      unit = 'item';
      unitGroup = 'item';
    }

    const windowStart = Math.max(0, idx - 32);
    const windowEnd = Math.min(src.length, idx + m[0].length + 28);
    const context = src.slice(windowStart, windowEnd);
    const topicTokens = tokenizeConcept(context).slice(0, 6);
    if (topicTokens.length === 0) continue;

    claims.push({
      raw: normalizeSpace(m[0]),
      operator: normalizeSpace(m[1] || '').toLowerCase(),
      value: val,
      normalizedValue,
      unit,
      unitGroup,
      topicTokens,
    });
  }
  return claims;
}

/**
 * Classifies clauses into structured engineering requirements, prohibitions, and polarity.
 */
export function extractStructuredRequirements(clauses, sourceKind, sourceMeta = {}) {
  const out = [];
  for (const clause of clauses || []) {
    const text = normalizeSpace(clause.text);
    if (text.length < 12) continue;

    const isNegative = NEGATION_RE.test(text);
    const isRequired = REQUIREMENT_RE.test(text);
    const isMutationOrAllow = !isNegative && ALLOW_MUTATION_RE.test(text);
    const inReqSection = /requirement|acceptance|constraint|guardrail|security|contract|rule|non-goal|scope/i.test(clause.section || '');
    const numericClaims = extractNumericClaims(text);

    if (!isNegative && !isRequired && !isMutationOrAllow && !inReqSection && clause.kind !== 'list_item' && numericClaims.length === 0) {
      continue;
    }

    const tokens = tokenizeConcept(text);
    if (tokens.length < 2) continue;

    const polarity = isNegative ? 'PROHIBITION' : (isMutationOrAllow ? 'ALLOW_MUTATION' : 'OBLIGATION');
    out.push({
      text,
      section: clause.section || 'Overview',
      kind: clause.kind || 'paragraph',
      polarity,
      isNormative: isNegative || isRequired || inReqSection || clause.kind === 'list_item',
      tokens,
      numericClaims,
      sourceKind,
      sourceMeta,
    });
  }
  return out;
}

/**
 * Extracts Confluence page IDs from Forge/Atlassian Cloud URLs cleanly.
 */
export function extractConfluencePageIdsFromUrls(urls) {
  const ids = new Set();
  for (const raw of urls || []) {
    const s = String(raw || '');
    const m1 = s.match(/\/wiki\/(?:spaces\/[^/]+\/)?pages\/(\d{4,20})(?:[/?#]|$)/i);
    if (m1) ids.add(m1[1]);
    const m2 = s.match(/[?&]pageId=(\d{4,20})(?:&|#|$)/i);
    if (m2) ids.add(m2[1]);
  }
  return Array.from(ids);
}
