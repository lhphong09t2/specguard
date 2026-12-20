/**
 * Deterministic extractors converting Jira ADF, Confluence Storage XHTML, and
 * comment bodies into structured engineering clauses, constraints, and numeric thresholds.
 * Pure, dependency-free, and strictly read-only.
 */

const STOPWORDS = new Set([
  'a', 'after', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'before', 'being', 'by', 'can', 'could',
  'did', 'do', 'does', 'during', 'for', 'from', 'had', 'has', 'have', 'how', 'in', 'into', 'is',
  'it', 'its', 'may', 'might', 'of', 'on', 'or', 'our', 'that', 'the', 'their', 'then',
  'there', 'these', 'this', 'those', 'to', 'until', 'use', 'using', 'via', 'was', 'we', 'were',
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
  signatures: 'hmac',
  verify: 'validate',
  validates: 'validate',
  validated: 'validate',
  validating: 'validate',
  parse: 'parse',
  parses: 'parse',
  parsed: 'parse',
  parsing: 'parse',
};

const PRESERVE_STEM_WORDS = new Set([
  'status', 'https', 'cors', 'redis', 'tls', 'kvs', 'oauth', 'bytes',
  'pass', 'bypass', 'less', 'process', 'access', 'success', 'ingress',
  'egress', 'address', 'express', 'ops', 'devops', 'secops', 'nexus',
]);

const STEM_CANONICAL_RESTORE = {
  validat: 'validate',
  verif: 'validate',
  signatur: 'hmac',
  pars: 'parse',
  cach: 'cache',
  rout: 'api',
  handl: 'api',
  enforc: 'enforce',
  requir: 'require',
  ensur: 'ensure',
  expos: 'expose',
  disabl: 'disable',
  enabl: 'enable',
  mutat: 'mutate',
  modif: 'modify',
  configur: 'configure',
  authenticat: 'authenticate',
  authoriz: 'authorize',
  retri: 'retry',
  sanitiz: 'sanitize',
  normaliz: 'normalize',
  compil: 'compile',
};

const NEGATION_RE = /\b(must\s+not|shall\s+not|do\s+not|don't|never|cannot|can't|prohibit(?:ed|s)?|forbid(?:den|s)?|disallow(?:ed|s)?|block(?:ed|ing)?|read[- ]?only|no\s+external|zero\s+egress|without|disable(?:d|s)?|reject(?:ed|s)?|exclude(?:d|s)?)\b/i;
const REQUIREMENT_RE = /\b(must|shall|should|require(?:d|s)?|enforce(?:d|s)?|ensure(?:d|s)?|always|mandatory|acceptance\s+criteria|verify|validate|bound(?:ed)?|cap(?:ped)?|limit(?:ed)?|at\s+most|at\s+least)\b/i;
const STRONG_ALLOW_MUTATION_RE = /\b(allow(?:ed|s)?|enable(?:d|s)?|permit(?:ted|s)?|grant(?:ed|s)?|skip(?:ped|ping|s)?|bypass(?:ed|es|ing)?|auto[- ]?publish|send\s+external|update\s+directly)\b/i;
const MUTATION_VERB_RE = /\b(write|writes|mutate|post|put|patch|delete|modify|egress|unauthenticated)\b/i;
const SECURITY_CONTROL_VERB_RE = /\b(validate|validates|validated|verify|verifies|verified|encrypt|hmac|sha-?256|sha-?512|auth\w*|sanitize|sanitizes|rate[- ]?limit|timeout)\b/i;
const NUMERIC_BOUND_NEGATION_RE = /\b(?:must\s+not|shall\s+not|cannot|can't|never|do\s+not)\s+exceed\b|\bno\s+more\s+than\b|\bno\s+less\s+than\b/i;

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
    le: '<=',
    ge: '>=',
    rsquo: "'",
    lsquo: "'",
    ldquo: '"',
    rdquo: '"',
    hellip: '...',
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
  if (!token || PRESERVE_STEM_WORDS.has(token) || CONCEPT_SYNONYMS[token]) return token;
  if (/(?:us|is|os|ss)$/.test(token) && token.length > 3) return token;
  let stem = token;
  if (stem.length > 5 && stem.endsWith('ing')) stem = stem.slice(0, -3);
  else if (stem.length > 4 && stem.endsWith('ies')) stem = `${stem.slice(0, -3)}y`;
  else if (stem.length > 4 && stem.endsWith('ed')) stem = stem.slice(0, -2);
  else if (stem.length > 4 && stem.endsWith('es')) stem = stem.slice(0, -2);
  else if (stem.length > 3 && stem.endsWith('s')) stem = stem.slice(0, -1);
  return STEM_CANONICAL_RESTORE[stem] || stem;
}

export function sanitizeSearchPhrase(text, maxTerms = 4) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
  return Array.from(new Set(words)).slice(0, maxTerms).join(' ');
}

export function tokenizeConcept(text) {
  const preNormalized = String(text || '').toLowerCase().replace(/read[- ]only/g, 'readonly');
  const raw = preNormalized
    .replace(/[^a-z0-9_/-]+/g, ' ')
    .split(/[\s/_-]+/)
    .map((t) => {
      const clean = t.trim();
      if (!clean) return '';
      if (CONCEPT_SYNONYMS[clean]) return CONCEPT_SYNONYMS[clean];
      const stemmed = stemToken(clean);
      return CONCEPT_SYNONYMS[stemmed] || stemmed;
    })
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return Array.from(new Set(raw));
}

const ADF_BLOCK_NODE_TYPES = new Set([
  'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem',
  'taskList', 'taskItem', 'blockquote', 'panel', 'expand', 'nestedExpand',
  'table', 'tableRow', 'tableCell', 'tableHeader', 'codeBlock',
]);

function extractInlineAdfText(node, linksOut = []) {
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node.marks)) {
    for (const m of node.marks) {
      if (m?.type === 'link' && m.attrs?.href) linksOut.push(String(m.attrs.href));
    }
  }
  switch (node.type) {
    case 'text':
      return String(node.text || '');
    case 'hardBreak':
      return ' ';
    case 'emoji':
      return String(node.attrs?.shortName || node.attrs?.text || '');
    case 'mention':
      return String(node.attrs?.text || '@user');
    case 'date': {
      const rawTs = Number(node.attrs?.timestamp);
      if (Number.isFinite(rawTs) && rawTs > 0) {
        const ms = rawTs < 1e12 ? rawTs * 1000 : rawTs;
        return new Date(ms).toISOString().slice(0, 10);
      }
      return '[date]';
    }
    case 'status':
      return `[${String(node.attrs?.text || 'STATUS')}]`;
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard': {
      const url = node.attrs?.url ? String(node.attrs.url) : (node.attrs?.originalUrl ? String(node.attrs.originalUrl) : '');
      if (url) linksOut.push(url);
      return url ? ` ${url} ` : '';
    }
    default: {
      if (!Array.isArray(node.content)) return '';
      const hasBlockChild = node.content.some((c) => ADF_BLOCK_NODE_TYPES.has(c?.type));
      const sep = hasBlockChild ? ' ' : '';
      return node.content.map((child) => extractInlineAdfText(child, linksOut)).join(sep);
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
    if (node.type === 'expand' || node.type === 'nestedExpand' || node.type === 'panel') {
      const prevSection = currentSection;
      const titleText = normalizeSpace(node.attrs?.title || '');
      if (titleText) {
        currentSection = titleText;
        textParts.push(`### ${titleText}`);
      }
      for (const child of node.content || []) walkBlock(child);
      currentSection = prevSection;
      return;
    }
    if (node.type === 'taskItem' || node.type === 'listItem') {
      const parts = [];
      let inlineBuf = [];
      const flushInline = () => {
        if (inlineBuf.length === 0) return;
        const line = normalizeSpace(inlineBuf.map((c) => extractInlineAdfText(c, links)).join(''));
        if (line) parts.push(line);
        inlineBuf = [];
      };
      for (const child of node.content || []) {
        if (!child || typeof child !== 'object') continue;
        if (child.type === 'paragraph') {
          flushInline();
          const line = normalizeSpace(extractInlineAdfText(child, links));
          if (line) parts.push(line);
        } else if (ADF_BLOCK_NODE_TYPES.has(child.type)) {
          flushInline();
          walkBlock(child);
        } else {
          inlineBuf.push(child);
        }
      }
      flushInline();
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
    if (node.type === 'inlineCard' || node.type === 'blockCard' || node.type === 'embedCard') {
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

  const cdataPlaceholders = [];
  let staged = raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<ac:structured-macro[^>]*ac:name=["']code["'][^>]*>[\s\S]*?<\/ac:structured-macro>/gi, (macro) => {
      const bodyMatch = macro.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
      const snippet = normalizeSpace(bodyMatch ? bodyMatch[1] : macro.replace(/<[^>]+>/g, ' '));
      return snippet ? `\n[CODE_BLOCK] ${snippet.slice(0, 320)}\n` : '\n';
    })
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_full, inner) => {
      const token = `\u0000CDATA${cdataPlaceholders.length}\u0000`;
      cdataPlaceholders.push(inner);
      return token;
    })
    .replace(/<ac:parameter[^>]*ac:name=["']title["'][^>]*>([\s\S]*?)<\/ac:parameter>/gi, '\n### $1\n')
    .replace(/<ac:parameter[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ')
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, '\n## $2\n')
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_full, rowHtml) => {
      const cells = [];
      for (const cm of rowHtml.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)) {
        const cellText = normalizeSpace(
          cm[1]
            .replace(/<br\s*\/?>/gi, ' ')
            .replace(/<\/(?:p|div|li)>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
        );
        if (cellText) cells.push(cellText);
      }
      return cells.length > 0 ? `\n[TABLE_ROW] ${cells.join(' | ')}\n` : '\n';
    })
    .replace(/<li\b[^>]*>\s*(?:<p\b[^>]*>)?/gi, '\n- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<ac:task-body[^>]*>\s*(?:<p\b[^>]*>)?/gi, '\n- ')
    .replace(/<\/ac:task-body>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|blockquote|ac:rich-text-body)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  staged = staged.replace(/\u0000CDATA(\d+)\u0000/g, (_m, i) => ` ${cdataPlaceholders[Number(i)] || ''} `);
  const clean = decodeHtmlEntities(staged);
  const rawLines = clean
    .split(/\n+/)
    .map((line) => line.replace(/^\|+\s*/, '').replace(/\s+\|\s*$/, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const lines = [];
  const clauses = [];
  let currentSection = 'Specification';
  for (const line of rawLines) {
    if (line.startsWith('## ')) {
      currentSection = line.slice(3).trim() || currentSection;
      lines.push(line);
      continue;
    }
    if (line.startsWith('### ')) {
      currentSection = line.slice(4).trim() || currentSection;
      lines.push(line);
      continue;
    }
    if (line.startsWith('[CODE_BLOCK] ')) {
      const codeBody = line.slice(13).trim();
      if (codeBody) {
        lines.push(`\`${codeBody.slice(0, 240)}\``);
        clauses.push({ section: currentSection, kind: 'code', text: codeBody });
      }
      continue;
    }
    if (line.startsWith('[TABLE_ROW] ')) {
      const rowBody = line.slice(12).trim();
      if (rowBody) {
        lines.push(rowBody);
        clauses.push({ section: currentSection, kind: 'table_row', text: rowBody });
      }
      continue;
    }
    if (line.startsWith('- ')) {
      const body = line.slice(2).trim();
      if (body) {
        lines.push(line);
        clauses.push({ section: currentSection, kind: 'list_item', text: body });
      }
      continue;
    }
    lines.push(line);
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

function normalizeNumericOperator(rawOp) {
  const op = normalizeSpace(rawOp || '').toLowerCase();
  if (op === '≤') return '<=';
  if (op === '≥') return '>=';
  if (op === 'less than') return '<';
  if (op === 'more than') return '>';
  if (op === 'under' || op === 'below' || op === 'not exceed' || op === 'exceed') return '<=';
  return op;
}

/**
 * Extracts normalized numeric thresholds and units (e.g. `<= 100`, `10s`, `256 KB`, `0`).
 */
export function extractNumericClaims(text) {
  const claims = [];
  const src = String(text || '');
  const re = /(?:(<=|>=|≤|≥|<|>|max(?:imum)?|min(?:imum)?|at\s+most|at\s+least|within|up\s+to|under|below|not\s+exceed|exceed|less\s+than|more\s+than|zero)\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d.,])\s*(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|min|m|hours?|hrs?|h|days?|d|bytes?|b|kib|mib|gib|kb|mb|gb|percent|%|items?|requests?|issues?|pages?|retries|users?|concurrency)?(?=\b|[^a-zA-Z0-9])/gi;

  for (const m of src.matchAll(re)) {
    const rawOpExact = normalizeSpace(m[1] || '').toLowerCase();
    const rawOp = normalizeNumericOperator(rawOpExact);
    const rawNum = m[2];
    const unitRaw = (m[3] || '').toLowerCase();
    const matchStart = m.index ?? 0;
    const matchEnd = matchStart + m[0].length;
    const numOffset = m[0].indexOf(rawNum);
    const numStart = matchStart + Math.max(0, numOffset);
    // Reject embedded tokens like SHA256, OAuth2, v2, SEC-12, HTTP 500s
    const charBeforeNum = numStart > 0 ? src[numStart - 1] : '';
    if (!m[1] && /[A-Za-z0-9_-]/.test(charBeforeNum)) continue;
    const beforeWide = src.slice(Math.max(0, numStart - 16), numStart);
    if (/\bhttps?(?:\/[\d.]+)?\s*(?:status\s*)?$/i.test(beforeWide)) continue;

    const val = Number.parseFloat(rawNum.replace(/,/g, ''));
    if (!Number.isFinite(val)) continue;
    if (!rawOp && !unitRaw) continue;
    if (!unitRaw && (val === 2025 || val === 2026 || val === 2027) && !rawOp) continue;
    if (!rawOp && !unitRaw && val <= 1) continue;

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
    } else if (unit === 'b' || unit === 'byte' || unit === 'bytes') {
      unit = 'bytes';
      unitGroup = 'size';
      normalizedValue = val / 1024;
    } else if (unit === 'kb' || unit === 'kib') {
      unit = unit === 'kib' ? 'kib' : 'kb';
      unitGroup = 'size';
      normalizedValue = val;
    } else if (unit === 'mb' || unit === 'mib') {
      unit = unit === 'mib' ? 'mib' : 'mb';
      unitGroup = 'size';
      normalizedValue = val * 1024;
    } else if (unit === 'gb' || unit === 'gib') {
      unit = unit === 'gib' ? 'gib' : 'gb';
      unitGroup = 'size';
      normalizedValue = val * 1024 * 1024;
    } else if (unit === 'percent' || unit === '%') {
      unit = '%';
      unitGroup = '%';
    } else if (unit === 'retries') {
      unit = 'retry';
      unitGroup = 'retry';
    } else if (/^(requests?|items?|issues?|pages?|users?|concurrency)$/.test(unit)) {
      unit = unit === 'items' ? 'item' : (unit.endsWith('s') && unit.length > 3 ? unit.slice(0, -1) : unit);
      unitGroup = unit;
    } else if (unit.endsWith('s') && unit.length > 3) {
      unit = unit.slice(0, -1);
      unitGroup = unit;
    }

    let windowStart = Math.max(0, matchStart - 36);
    while (windowStart > 0 && /[A-Za-z0-9_-]/.test(src[windowStart - 1])) windowStart -= 1;
    let windowEnd = Math.min(src.length, matchEnd + 28);
    while (windowEnd < src.length && /[A-Za-z0-9_-]/.test(src[windowEnd])) windowEnd += 1;
    const context = `${src.slice(windowStart, matchStart)} ${src.slice(matchEnd, windowEnd)}`;
    const topicTokens = tokenizeConcept(context).slice(0, 6);
    if (topicTokens.length === 0) continue;

    let comparatorHint = 'EQ';
    let strict = false;
    if (/^(>=|>|min(?:imum)?|at\s+least|more\s+than)$/.test(rawOpExact)) {
      comparatorHint = 'MIN';
      strict = rawOpExact === '>' || rawOpExact === 'more than';
    } else if (/^(<=|≤|<|max(?:imum)?|at\s+most|within|up\s+to|under|below|not\s+exceed|exceed|less\s+than|zero)$/.test(rawOpExact)) {
      comparatorHint = 'MAX';
      strict = rawOpExact === '<' || rawOpExact === 'under' || rawOpExact === 'below' || rawOpExact === 'less than';
    }

    claims.push({
      raw: normalizeSpace(m[0]),
      operator: rawOp,
      comparatorHint,
      strict,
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
    if (clause.kind === 'code') continue;
    const text = normalizeSpace(clause.text);
    if (text.length < 12) continue;

    const numericClaims = extractNumericClaims(text);
    const hasNumericBoundNegation = NUMERIC_BOUND_NEGATION_RE.test(text)
      && numericClaims.length > 0
      && !/\b(post|put|patch|delete|write|log|expose|leak|skip|bypass|disable|allow|enable)\b/i.test(text);
    const isNegative = !hasNumericBoundNegation && NEGATION_RE.test(text);
    const isRequired = REQUIREMENT_RE.test(text);
    const hasStrongMutationEnable = STRONG_ALLOW_MUTATION_RE.test(text);
    const hasPassiveMutationTerm = MUTATION_VERB_RE.test(text) && !SECURITY_CONTROL_VERB_RE.test(text);
    const isMutationOrAllow = !isNegative && (hasStrongMutationEnable || hasPassiveMutationTerm);
    const inReqSection = /requirement|acceptance|constraint|guardrail|security|contract|rule|non-goal|scope/i.test(clause.section || '');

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
    const s = String(raw || '').trim();
    if (!s) continue;
    if (/^\d{3,20}$/.test(s)) {
      ids.add(s);
      continue;
    }
    const m1 = s.match(/\/wiki\/(?:spaces\/[^/]+\/)?pages\/(?:edit-v2\/)?(\d{3,20})(?:[/?#]|$)/i);
    if (m1) ids.add(m1[1]);
    const m2 = s.match(/(?:^|[?&])pageId=(\d{3,20})(?:&|#|$)/i);
    if (m2) ids.add(m2[1]);
  }
  return Array.from(ids);
}
