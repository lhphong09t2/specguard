/**
 * Dynamic Confluence Spec-to-Code Contract Compiler & Pre-Ship Patch Gate.
 * Pure, deterministic, 0-egress, 0-eval static verifier comparing added patch/code lines
 * against executable invariants compiled from Confluence specification clauses.
 */

import {
  extractNumericClaims,
  extractStructuredRequirements,
  normalizeSpace,
  tokenizeConcept,
} from './parsers.js';
import { analyzeSpecDrift } from './driftEngine.js';

const MAX_PATCH_CHARS = 64000;
const MAX_EVAL_DEPTH = 16;
const MAX_VIOLATIONS_PER_CONTRACT = 5;

const WRITE_METHOD_NAMES = new Set(['post', 'put', 'patch', 'delete']);
const READ_ONLY_HINT_RE = /(?:read[-\s]?only|get[-\s]?only|only\s+(?:accept|allow|support)\s+get|without\s+(?:post|put|patch|delete|write)|(?:must\s+not|shall\s+not|never|do\s+not|prohibit\w*|forbid\w*|disallow\w*|no)\s+(?:expose\s+)?(?:post|put|patch|delete|write\s+handler\w*|mutat\w*|modif\w*)|no\s+(?:post|put|patch|delete)\s+(?:write|route|handler))/i;
const ENDPOINT_HINT_RE = /\b(?:endpoint|endpoints|route|routes|handler|handlers|api|status|webhook|http|method|write)\b/i;

const CRYPTO_SPEC_RE = /\b(?:hmac|sha-?256|sha-?512|signature|signatures|timingSafeEqual|webhook\s+secret|signed\s+payload|jwt|oauth|bearer\s+token)\b/i;
const BEFORE_PARSE_RE = /\bbefore\s+(?:parsing|json|processing|handling|decoding|reading)\b/i;

const FLOOR_RE = /(?:>=|>|\bmin(?:imum)?\b|\bat\s+least\b|\bmore\s+than\b|\bno\s+less\s+than\b)/i;
const CEILING_RE = /(?:<=|<|\bmax(?:imum)?\b|\bat\s+most\b|\bwithin\b|\bup\s+to\b|\bmust\s+not\s+exceed\b|\bnot\s+exceed\b|\bno\s+more\s+than\b|\bunder\b|\bbelow\b|\bstay\s*<=)/i;
const STRICT_FLOOR_RE = /(?:^>(?!=)|\bmore\s+than\b)/i;
const STRICT_CEILING_RE = /(?:^<(?!=)|\bunder\b|\bbelow\b|\bless\s+than\b)/i;
const RETENTION_CONTEXT_RE = /\b(?:audit|retention|archive|backup|history|ttl|purge|expire|cookie|compliance)\b/i;
const RUNTIME_TIME_CONTEXT_RE = /\b(?:timeout|retry|retries|backoff|latency|delay|wait|deadline|heartbeat|connect)\b/i;

const LOG_SECRET_ACTION_RE = /(?:(?:\b(?:never|must\s+not|shall\s+not|do\s+not|don't|prohibit\w*|forbid\w*|disallow\w*)\b.*\b(?:log|logs|logged|logging|print|expose|leak)\b)|(?:\b(?:log|logs|logged|logging|print|expose|leak)\b.*\b(?:never|must\s+not|prohibit\w*)\b))/i;
const LOG_SECRET_NOUN_RE = /\b(?:secret|secrets|token|tokens|key|keys|api[-_\s]?key|password|passwords|credential|credentials|signature|authorization|bearer)\b/i;

const UNSAFE_SINK_SPEC_RE = /(?:\b(?:never|must\s+not|shall\s+not|do\s+not|prohibit\w*|forbid\w*|disallow\w*|no|avoid|prevent)\b.*\b(?:eval|new\s+function|innerhtml|dangerouslysetinnerhtml|child_process|shell\s+exec|sql\s+injection|raw\s+sql|dynamic\s+code\s+execution)\b|\b(?:parameterized|prepared)\s+(?:sql|queries)\b)/i;
const TRANSPORT_HTTPS_SPEC_RE = /(?:\bhttps\s+only\b|\benforce\s+(?:https|tls)\b|\bmust\s+use\s+https\b|\b(?:never|must\s+not|prohibit\w*|forbid\w*|disallow\w*|no)\b.*\b(?:plaintext\s+http|http:\/\/|unencrypted\s+http)\b)/i;
const CORS_WILDCARD_SPEC_RE = /(?:\b(?:cors|access-control-allow-origin)\b.*(?:\b(?:wildcard|restrict\w*|allowlist\w*|prohibit\w*|forbid\w*|disallow\w*|never|must\s+not)\b|\*)|(?:\b(?:wildcard|prohibit\w*|forbid\w*|disallow\w*|never|must\s+not)\b|\*).*\b(?:cors|access-control-allow-origin)\b)/i;

const TIME_VAR_HINT_RE = /(?:timeout|retry_?delay|retry_?timeout|retry_?backoff|backoff|latency|duration|deadline|delay|wait|interval)/i;
const TIME_EXCLUDE_RE = /(?:retry_?count|retry_?max|max_?retries|attempts?|retries|cache_?ttl|jwt_?ttl|session_?ttl|port|status|code|index|idx|windowsize|batchsize|pagesize)/i;
const SIZE_VAR_HINT_RE = /(?:payload|body|maxbytes|max_bytes|maxpayload|max_payload|contentlength|content_length|buffer|maxsize|max_size|max_body|max_payload|limit)/i;
const SIZE_EXCLUDE_RE = /(?:(?:page|batch|pool|chunk|window|font|icon|grid|tab|queue|cache|step|team|list|array)_?size|(?:rate|query|page|row|result|concurrency|retry|loop|depth|connection)_?limit|retry_?(?:count|max)|max_?retries)/i;
const COUNT_VAR_HINT_RE = /(?:retri(?:es|ed)|retry_?count|retry_?max|max_?retries|max_?attempts|attempts|rate_?limit|max_?requests|requests_?limit|concurrency|max_?concurrency|max_?items|batch_?limit)/i;

const BODY_PARSER_CTX_RE = /\b(?:json|urlencoded|raw|text|body|payload|bodyParser|multer|busboy|express|fastify)\b/i;
const WRITE_ROUTE_CALL_RE = /\b(?:[A-Za-z_$][\w$]*(?:router|app|server|api|bp|mux|r))\s*\.\s*(post|put|patch|delete)\s*\(/i;
const ROUTE_CHAIN_CALL_RE = /\.route\s*\([^)]*\)\s*\.\s*(post|put|patch|delete)\s*\(/i;
const NEXT_ROUTE_EXPORT_RE = /\bexport\s+(?:async\s+)?function\s+(POST|PUT|PATCH|DELETE)\s*\(/;
const SPRING_MAPPING_RE = /@(Post|Put|Patch|Delete)Mapping\b/i;
const GO_METHOD_RE = /\bhttp\.Method(Post|Put|Patch|Delete)\b/;
const FLASK_ROUTE_METHODS_RE = /\.\s*route\s*\([^)]*methods\s*=\s*\[[^\]]*['"](POST|PUT|PATCH|DELETE)['"]/i;
const METHOD_ASSIGN_RE = /\bmethod\s*[:=]\s*['"`]([A-Za-z]+)['"`]/i;
const OUTBOUND_HTTP_CALL_RE = /\b(?:fetch|axios|got|superagent|ky|needle|urllib|requests\.(?:get|post|put|patch|delete)|https?\.request)\b/i;

const CRYPTO_CALL_RE = /\b(?:createHmac|timingSafeEqual|verify\w*(?:Signature|Hmac|Webhook|Token)\w*|check\w*Signature|validate\w*Signature|hmac\.compare_digest|crypto\.subtle\.verify)\s*\(/i;
const CRYPTO_MIDDLEWARE_RE = /\b(?:router|app|server|fastify)\s*\.\s*(?:get|post|put|patch|delete|use)\s*\([^)]*\b(?:verify\w*(?:Hmac|Signature|Webhook)|require\w*(?:Hmac|Signature)|hmac\w*Middleware)\b/i;
const JSON_PARSE_CALL_RE = /\b(?:JSON\.parse|req\.json|request\.json|express\.json|bodyParser\.json|json\.loads|json\.Unmarshal|objectMapper\.readValue)\s*\(|\bexpress\.json\s*\(/;
const WEBHOOK_HANDLER_CODE_RE = /\b(?:JSON\.parse|express\.json|bodyParser\.json|req\.rawBody|req\.body|request\.body|handleWebhook|webhookHandler|json\.loads|json\.Unmarshal|router\.(?:get|post|put|patch|delete)|app\.(?:get|post|put|patch|delete)|@(?:app|bp)\.(?:get|post)|http\.Handler|ResponseEntity)\b/i;
const WEBHOOK_FILE_HINT_RE = /(?:webhook|route|routes|handler|controller|api|server|gateway|endpoint)/i;
const AUTH_BYPASS_RE = /(?:skip(?:Webhook|Hmac|Sig\w*|Verify\w*|Auth\w*)|disable(?:Verify\w*|Hmac|Auth\w*)|bypass(?:Hmac|Signature|Auth)|(?:verify(?:Hmac|Signature)|AUTH_ENABLED)\s*[:=]\s*(?:false|False|0))/i;
const LOG_CALL_RE = /\b(?:console\.(?:log|info|debug|warn|error)|logger\.(?:info|debug|warn|error|fatal)|logging\.(?:info|debug|warning|error)|print|fmt\.Println|fmt\.Printf)\s*\(/i;
const SECRET_IDENT_RE = /\b(?:secret|secrets|apiKey|api_key|privateKey|private_key|webhookSecret|webhook_secret|signingSecret|signing_secret|password|passwords|token|tokens|accessToken|access_token|authorization|bearer|signature|hmacSecret)\b/i;

/**
 * Strips inline/block JS & Python comments while preserving quoted strings.
 */
function stripCommentsFromCode(text, state = { inBlockComment: false }, allowHashComments = true) {
  const src = String(text || '');
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        out += '  ';
        i += 2;
      } else {
        out += ' ';
        i += 1;
      }
      continue;
    }

    if ((inSingle || inDouble || inBacktick) && ch === '\\') {
      out += ch + (next || '');
      i += 2;
      continue;
    }
    if (!inDouble && !inBacktick && ch === "'") {
      inSingle = !inSingle;
      out += ch;
      i += 1;
      continue;
    }
    if (!inSingle && !inBacktick && ch === '"') {
      inDouble = !inDouble;
      out += ch;
      i += 1;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inBacktick = !inBacktick;
      out += ch;
      i += 1;
      continue;
    }

    if (!inSingle && !inDouble && !inBacktick) {
      if (ch === '/' && next === '*') {
        state.inBlockComment = true;
        out += '  ';
        i += 2;
        continue;
      }
      if (
        (ch === '/' && next === '/')
        || (allowHashComments && ch === '#' && next !== '!' && src[i - 1] !== '.')
      ) {
        break;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Strips quoted string contents (preserving string delimiters for structure checks).
 */
function stripQuotedLiterals(code) {
  const src = String(code || '');
  let out = '';
  let quote = null;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        out += '  ';
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ch;
      } else {
        out += ' ';
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    }
    out += ch;
  }
  return out;
}

const NON_HASH_COMMENT_EXT_RE = /\.(?:js|mjs|cjs|jsx|ts|tsx|go|java|kt|rs|c|cpp|cc|h|hpp|cs|swift|php)$/i;

function buildSanitizedEntries(entries) {
  const stateByFile = new Map();
  return entries.map((entry) => {
    const state = stateByFile.get(entry.file) || { inBlockComment: false };
    if (!stateByFile.has(entry.file)) stateByFile.set(entry.file, state);
    const allowHash = !NON_HASH_COMMENT_EXT_RE.test(entry.file || '');
    const codeNoComments = stripCommentsFromCode(entry.text, state, allowHash);
    const codeNoCommentsOrStrings = stripQuotedLiterals(codeNoComments);
    const trimmedCode = codeNoComments.trim();
    const isCommentOnly = trimmedCode.length === 0;
    const isImportOrExport = /^(?:import\s+|from\s+\S+\s+import\s+|export\s+\{[^}]*\}\s+from\b|(?:const|let|var)\s+[^=]+=\s*require\s*\()/.test(trimmedCode);
    return {
      ...entry,
      codeNoComments,
      codeNoCommentsOrStrings,
      isCommentOnly,
      isImportOrExport,
    };
  });
}

function stripInlineComment(expr) {
  return stripCommentsFromCode(String(expr || ''), { inBlockComment: false })
    .replace(/\s+as\s+(?:const|number|string|unknown|any)\b/gi, '')
    .trim();
}

function cleanDiffPath(rawTarget) {
  let target = String(rawTarget || '').split('\t')[0].trim();
  if (target.startsWith('"') && target.endsWith('"') && target.length >= 2) {
    target = target.slice(1, -1);
  }
  if (target.startsWith('b/') || target.startsWith('a/')) target = target.slice(2);
  return target;
}

/**
 * Parses unified git diffs and raw code snippets, returning added lines AND unchanged context lines per file.
 */
export function parsePatchWithContext(codeSnippetOrDiff) {
  const rawFull = String(codeSnippetOrDiff || '');
  const truncated = rawFull.length > MAX_PATCH_CHARS;
  const raw = rawFull.slice(0, MAX_PATCH_CHARS);
  if (!raw.trim()) {
    return { added: [], contextByFile: new Map(), isUnifiedDiff: false, deletionOnly: false, truncated };
  }

  const normalized = raw.replace(/\r\n/g, '\n');
  const hasDiffHeader = /^(?:diff --git |@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@)/m.test(normalized);
  const hasMinusPlusPair = /^---\s+\S[\s\S]*?\n\+\+\+\s+\S/m.test(normalized);
  const isUnifiedDiff = hasDiffHeader || hasMinusPlusPair;

  const lines = normalized.split('\n');
  const added = [];
  const contextByFile = new Map();
  const pushContext = (file, line, text) => {
    if (!contextByFile.has(file)) contextByFile.set(file, []);
    contextByFile.get(file).push({ file, line, text });
  };

  if (!isUnifiedDiff) {
    let currentFile = 'snippet.js';
    const firstFileHint = lines[0]?.match(/^\+?\s*(?:\/\/|#)\s*file:\s*([^\s]+)\s*$/i);
    if (firstFileHint) currentFile = firstFileHint[1];

    const bodyLines = firstFileHint ? lines.slice(1) : lines;
    const hasPlusLines = bodyLines.some((l) => /^\+(?!\+)/.test(l));
    const hasMinusOrSpace = bodyLines.some((l) => /^-(?!-)/.test(l) || /^ [^\s]/.test(l));
    const firstPlus = bodyLines.find((l) => /^\+(?!\+)/.test(l)) || '';
    const looksPartialPlus = /^\+(?:const|let|var|import|export|router|app|server|function|async|def |func |@|\s*[A-Za-z_$/#'"{(\[])/.test(firstPlus);
    const looksLikePartialDiff = hasPlusLines
      && (hasMinusOrSpace || looksPartialPlus)
      && bodyLines.every((l) => !l.trim() || /^[+-]/.test(l) || /^ /.test(l));

    let lineNum = 0;
    let hadRemoved = false;
    lines.forEach((lineText, idx) => {
      if (idx === 0 && firstFileHint) return;
      if (looksLikePartialDiff && lineText.startsWith('-')) {
        hadRemoved = true;
        return;
      }
      lineNum += 1;
      const lineNo = firstFileHint ? idx + 1 : lineNum;
      if (looksLikePartialDiff && lineText.startsWith(' ') && !hasPlusLines) {
        pushContext(currentFile, lineNo, lineText.slice(1));
        return;
      }
      if (looksLikePartialDiff && lineText.startsWith(' ')) {
        pushContext(currentFile, lineNo, lineText.slice(1));
        return;
      }
      const cleanLine = looksLikePartialDiff && lineText.startsWith('+')
        ? lineText.slice(1)
        : lineText;
      added.push({ file: currentFile, line: lineNo, text: cleanLine });
    });
    return {
      added,
      contextByFile,
      isUnifiedDiff: looksLikePartialDiff,
      deletionOnly: looksLikePartialDiff && hadRemoved && added.length === 0,
      truncated,
    };
  }

  let currentFile = 'patch.js';
  let currentNewLine = 1;
  let inHunk = false;
  let oldRem = 0;
  let newRem = 0;
  let hadRemoved = false;

  for (const line of lines) {
    if (inHunk && (oldRem > 0 || newRem > 0)) {
      if (line.startsWith('+')) {
        added.push({ file: currentFile, line: currentNewLine, text: line.slice(1) });
        currentNewLine += 1;
        newRem = Math.max(0, newRem - 1);
        if (oldRem === 0 && newRem === 0) inHunk = false;
        continue;
      }
      if (line.startsWith('-')) {
        hadRemoved = true;
        oldRem = Math.max(0, oldRem - 1);
        if (oldRem === 0 && newRem === 0) inHunk = false;
        continue;
      }
      if (line.startsWith('\\')) {
        continue;
      }
      // Context line inside hunk (single leading space or blank normalized line)
      pushContext(currentFile, currentNewLine, line.startsWith(' ') ? line.slice(1) : line);
      currentNewLine += 1;
      oldRem = Math.max(0, oldRem - 1);
      newRem = Math.max(0, newRem - 1);
      if (oldRem === 0 && newRem === 0) inHunk = false;
      continue;
    }

    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/.+? b\/(.+)$/);
      if (m) currentFile = cleanDiffPath(m[1]);
      inHunk = false;
      continue;
    }
    if (line.startsWith('rename to ')) {
      currentFile = cleanDiffPath(line.slice(10));
      continue;
    }
    if (line.startsWith('+++ ')) {
      const rawTarget = line.slice(4).split('\t')[0].trim();
      if (rawTarget && rawTarget !== '/dev/null') {
        currentFile = cleanDiffPath(rawTarget);
      }
      continue;
    }
    if (line.startsWith('--- ')) {
      continue;
    }
    if (line.startsWith('@@ ')) {
      const m = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
      if (m) {
        oldRem = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
        currentNewLine = Number.parseInt(m[3], 10);
        newRem = m[4] !== undefined ? Number.parseInt(m[4], 10) : 1;
        inHunk = oldRem > 0 || newRem > 0;
      }
      continue;
    }
  }

  return {
    added,
    contextByFile,
    isUnifiedDiff: true,
    deletionOnly: hadRemoved && added.length === 0,
    truncated,
  };
}

/**
 * Parses unified git diff hunks (`+++ b/...`, `@@ -a,b +c,d @@`, `+line`) or raw pasted code snippets.
 * Returns normalized `{ file, line, text }` records for every added/provided line.
 */
export function parsePatchAddedLines(codeSnippetOrDiff) {
  return parsePatchWithContext(codeSnippetOrDiff).added;
}

function normalizeUnitAlias(unitRaw, unitGroup = null) {
  const u = String(unitRaw || '').toLowerCase().trim();
  if (!u) return null;
  if (/^(ms|msecs?|milliseconds?)$/.test(u)) return 'ms';
  if (/^(s|secs?|seconds?)$/.test(u)) return 's';
  if (u === 'm') return unitGroup === 'size' ? 'mb' : 'min';
  if (/^(min|mins|minutes?)$/.test(u)) return 'min';
  if (/^(h|hr|hrs|hours?)$/.test(u)) return 'h';
  if (/^(b|bytes?)$/.test(u)) return 'bytes';
  if (u === 'kb' || u === 'kib') return 'kb';
  if (u === 'mb' || u === 'mib') return 'mb';
  if (u === 'gb' || u === 'gib') return 'gb';
  return null;
}

function parseQuotedUnitValue(rawExpr) {
  const clean = stripInlineComment(String(rawExpr || ''));
  const m = clean.match(/^['"`]\s*(\d+(?:\.\d+)?)\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|h|hr|hrs|hours?|min|mins|minutes?|m|kib|mib|gib|kb|mb|gb|b|bytes?)?\s*['"`]$/i);
  if (!m) return null;
  const val = Number.parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || '').toLowerCase();
  return { value: val, explicitUnit: normalizeUnitAlias(unit) };
}

/**
 * Evaluates simple static numeric constant expressions (`30 * 1000`, `256 * 1024`, `30_000`, `2 ** 20`, `2 << 20`)
 * using a strict recursive descent parser with zero `eval` / `Function` calls.
 */
export function evaluateStaticConstant(expr, env = Object.create(null)) {
  const cleaned = stripInlineComment(String(expr || ''));
  if (!cleaned || cleaned.length > 160) return null;

  const quoted = parseQuotedUnitValue(cleaned);
  if (quoted) return quoted;

  const tokens = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if ((ch === '*' && cleaned[i + 1] === '*') || (ch === '<' && cleaned[i + 1] === '<') || (ch === '>' && cleaned[i + 1] === '>')) {
      tokens.push({ type: 'op', value: cleaned.slice(i, i + 2) });
      i += 2;
      continue;
    }
    if (/[+\-*/()]/.test(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '0' && (cleaned[i + 1] === 'x' || cleaned[i + 1] === 'X')) {
      let j = i + 2;
      while (j < cleaned.length && /[0-9a-fA-F_]/.test(cleaned[j])) j += 1;
      const hexStr = cleaned.slice(i, j).replace(/_/g, '');
      if (!/^0x[0-9a-f]+$/i.test(hexStr)) return null;
      const num = Number.parseInt(hexStr.slice(2), 16);
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = j;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(cleaned[i + 1] || ''))) {
      let j = i;
      while (j < cleaned.length && /[\d._]/.test(cleaned[j])) j += 1;
      if ((cleaned[j] === 'e' || cleaned[j] === 'E') && /[+-]?\d/.test(cleaned.slice(j + 1, j + 3))) {
        j += 1;
        if (cleaned[j] === '+' || cleaned[j] === '-') j += 1;
        while (j < cleaned.length && /[\d_]/.test(cleaned[j])) j += 1;
      }
      const numStr = cleaned.slice(i, j).replace(/_/g, '');
      if (!/^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(numStr)) return null;
      const num = Number.parseFloat(numStr);
      if (!Number.isFinite(num)) return null;
      tokens.push({ type: 'num', value: num });
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < cleaned.length && /[A-Za-z0-9_$]/.test(cleaned[j])) j += 1;
      const ident = cleaned.slice(i, j);
      if (!Object.prototype.hasOwnProperty.call(env, ident) || typeof env[ident] !== 'number') return null;
      tokens.push({ type: 'num', value: env[ident] });
      i = j;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;

  let pos = 0;
  function parseShift(depth) {
    if (depth > MAX_EVAL_DEPTH) return null;
    let left = parseExpr(depth + 1);
    if (left === null) return null;
    while (pos < tokens.length && tokens[pos].type === 'op' && (tokens[pos].value === '<<' || tokens[pos].value === '>>')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseExpr(depth + 1);
      if (right === null) return null;
      left = op === '<<' ? (left * (2 ** right)) : Math.trunc(left / (2 ** right));
    }
    return Number.isFinite(left) ? left : null;
  }

  function parseExpr(depth) {
    if (depth > MAX_EVAL_DEPTH) return null;
    let left = parseTerm(depth + 1);
    if (left === null) return null;
    while (pos < tokens.length && tokens[pos].type === 'op' && (tokens[pos].value === '+' || tokens[pos].value === '-')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseTerm(depth + 1);
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return Number.isFinite(left) ? left : null;
  }

  function parseTerm(depth) {
    if (depth > MAX_EVAL_DEPTH) return null;
    let left = parsePower(depth + 1);
    if (left === null) return null;
    while (pos < tokens.length && tokens[pos].type === 'op' && (tokens[pos].value === '*' || tokens[pos].value === '/')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parsePower(depth + 1);
      if (right === null || (op === '/' && right === 0)) return null;
      left = op === '*' ? left * right : left / right;
    }
    return Number.isFinite(left) ? left : null;
  }

  function parsePower(depth) {
    if (depth > MAX_EVAL_DEPTH) return null;
    const base = parseFactor(depth + 1);
    if (base === null) return null;
    if (pos < tokens.length && tokens[pos].type === 'op' && tokens[pos].value === '**') {
      pos += 1;
      const exp = parsePower(depth + 1);
      if (exp === null) return null;
      const res = base ** exp;
      return Number.isFinite(res) ? res : null;
    }
    return base;
  }

  function parseFactor(depth) {
    if (depth > MAX_EVAL_DEPTH || pos >= tokens.length) return null;
    const tok = tokens[pos];
    if (tok.type === 'op' && tok.value === '+') {
      pos += 1;
      return parseFactor(depth + 1);
    }
    if (tok.type === 'op' && tok.value === '-') {
      pos += 1;
      const v = parseFactor(depth + 1);
      return v === null ? null : -v;
    }
    if (tok.type === 'op' && tok.value === '(') {
      pos += 1;
      const v = parseShift(depth + 1);
      if (v === null || pos >= tokens.length || tokens[pos].value !== ')') return null;
      pos += 1;
      return v;
    }
    if (tok.type === 'num') {
      pos += 1;
      return tok.value;
    }
    return null;
  }

  const result = parseShift(0);
  if (result === null || pos !== tokens.length) return null;
  return { value: result, explicitUnit: null };
}

function inferIdentifierUnit(identifier, unitGroup, evaluated, fileName, lineText) {
  if (unitGroup === 'size' && evaluated?.explicitUnit === 'min' && /['"`]\s*\d+(?:\.\d+)?\s*m\s*['"`]/i.test(lineText)) {
    return 'mb';
  }
  if (evaluated?.explicitUnit) return evaluated.explicitUnit;
  const id = String(identifier || '');

  if (unitGroup === 'time') {
    if (/(?:_ms|ms|millis|milliseconds)$/i.test(id)) return 'ms';
    if (/(?:_sec|_secs|_s|sec|secs|seconds)$/i.test(id)) return 's';
    if (/(?:_min|_mins|min|mins|minutes)$/i.test(id)) return 'min';
    const inlineCommentUnit = lineText.match(/(?:\/\/|#)\s*(\d+(?:\.\d+)?)\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|min|mins|minutes?)\b/i);
    if (inlineCommentUnit) {
      const commentVal = Number.parseFloat(inlineCommentUnit[1]);
      if (Number.isFinite(commentVal) && Math.abs(commentVal - evaluated.value) < 1e-6) {
        return normalizeUnitAlias(inlineCommentUnit[2], 'time') || 'ms';
      }
    }
    if (/\.py$/i.test(fileName || '')) return 's';
    return 'ms';
  }

  if (unitGroup === 'size') {
    if (/(?:_bytes|bytes|byte)$/i.test(id)) return 'bytes';
    if (/(?:_kb|kb|_kib|kib)$/i.test(id)) return 'kb';
    if (/(?:_mb|mb|_mib|mib)$/i.test(id)) return 'mb';
    if (/(?:_gb|gb|_gib|gib)$/i.test(id)) return 'gb';
    const inlineCommentUnit = lineText.match(/(?:\/\/|#)\s*(\d+(?:\.\d+)?)\s*(bytes?|kib|mib|gib|kb|mb|gb)\b/i);
    if (inlineCommentUnit) {
      const commentVal = Number.parseFloat(inlineCommentUnit[1]);
      if (Number.isFinite(commentVal) && Math.abs(commentVal - evaluated.value) < 1e-6) {
        return normalizeUnitAlias(inlineCommentUnit[2], 'size') || 'bytes';
      }
    }
    return 'bytes';
  }

  return unitGroup;
}

function convertToCanonicalUnit(value, unit, unitGroup) {
  if (unitGroup === 'time') {
    if (unit === 'ms') return { canonicalValue: value, canonicalUnit: 'ms', display: `${value} ms` };
    if (unit === 's') return { canonicalValue: value * 1000, canonicalUnit: 'ms', display: `${value}s (${value * 1000} ms)` };
    if (unit === 'min') return { canonicalValue: value * 60000, canonicalUnit: 'ms', display: `${value}m (${value * 60000} ms)` };
    if (unit === 'h') return { canonicalValue: value * 3600000, canonicalUnit: 'ms', display: `${value}h` };
    return { canonicalValue: value, canonicalUnit: 'ms', display: `${value} ms` };
  }

  if (unitGroup === 'size') {
    if (unit === 'bytes') return { canonicalValue: value, canonicalUnit: 'bytes', display: `${value} bytes (${Math.round((value / 1024) * 10) / 10} KB)` };
    if (unit === 'kb') return { canonicalValue: value * 1024, canonicalUnit: 'bytes', display: `${value} KB (${value * 1024} bytes)` };
    if (unit === 'mb') return { canonicalValue: value * 1024 * 1024, canonicalUnit: 'bytes', display: `${value} MB (${value * 1024} KB)` };
    if (unit === 'gb') return { canonicalValue: value * 1024 * 1024 * 1024, canonicalUnit: 'bytes', display: `${value} GB` };
    return { canonicalValue: value, canonicalUnit: 'bytes', display: `${value} bytes` };
  }

  return { canonicalValue: value, canonicalUnit: unitGroup || 'count', display: `${value} ${unitGroup || ''}`.trim() };
}

function resolveClaimComparator(claim, text) {
  if (claim.comparatorHint === 'MIN' || claim.comparatorHint === 'MAX') {
    return { comparator: claim.comparatorHint, strict: Boolean(claim.strict) };
  }
  const idx = text.indexOf(claim.raw);
  const start = idx >= 0 ? Math.max(0, idx - 28) : 0;
  const end = idx >= 0 ? Math.min(text.length, idx + claim.raw.length + 12) : text.length;
  const localWin = text.slice(start, end);
  if (FLOOR_RE.test(localWin)) {
    return { comparator: 'MIN', strict: STRICT_FLOOR_RE.test(claim.operator || '') || /\b(?:more\s+than|above)\b/i.test(localWin) };
  }
  if (CEILING_RE.test(localWin)) {
    return { comparator: 'MAX', strict: STRICT_CEILING_RE.test(claim.operator || '') || /\b(?:under|below|less\s+than)\b/i.test(localWin) };
  }
  if (/\b(?:timeout|budget|cap|ceiling|limit)\b/i.test(localWin)) {
    return { comparator: 'MAX', strict: false };
  }
  return null;
}

/**
 * Compiles Confluence specification clauses into deterministic, executable code contracts.
 */
export function compileSpecContracts(confluenceSpecs = []) {
  const contracts = [];
  const seenKeys = new Set();

  for (const spec of confluenceSpecs || []) {
    if (!spec || !Array.isArray(spec.clauses)) continue;
    const reqs = extractStructuredRequirements(spec.clauses, 'CONFLUENCE_SPEC', {
      id: spec.id,
      title: spec.title,
      url: spec.url,
    });

    for (const req of reqs) {
      const text = req.text;
      const baseMeta = {
        specPageId: spec.id ? String(spec.id) : null,
        specTitle: spec.title || 'Confluence Specification',
        specUrl: spec.url || null,
        specSection: req.section || 'Specification',
        specQuote: text,
        topicTokens: req.tokens.slice(0, 8),
      };

      // 1. NO_MUTATION contract: strictly read-only / GET-only endpoints or write handler prohibition
      if (READ_ONLY_HINT_RE.test(text) && ENDPOINT_HINT_RE.test(text)) {
        const dedupeKey = `NO_MUTATION:${baseMeta.specPageId}:${tokenizeConcept(text).slice(0, 4).join('|')}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-NO-MUTATION`,
            ruleType: 'NO_MUTATION',
            severity: 'CRITICAL',
            summary: 'Read-only endpoint invariant: write HTTP route handlers/mutations prohibited',
            ...baseMeta,
          });
        }
      }

      // 2. NUMERIC_CEILING / NUMERIC_FLOOR contracts (time, size, and engineering counts: retries/requests/concurrency)
      for (const claim of req.numericClaims || []) {
        const isCount = claim.unitGroup === 'retry' || claim.unitGroup === 'request' || claim.unitGroup === 'concurrency' || claim.unitGroup === 'item';
        if (claim.unitGroup !== 'time' && claim.unitGroup !== 'size' && !isCount) continue;

        if (claim.unitGroup === 'time' && (claim.unit === 'day' || RETENTION_CONTEXT_RE.test(text)) && !RUNTIME_TIME_CONTEXT_RE.test(text)) {
          continue;
        }

        const resolved = resolveClaimComparator(claim, text);
        if (!resolved && !claim.operator) continue;
        const comparator = resolved ? resolved.comparator : 'MAX';
        const strict = resolved ? resolved.strict : false;

        const thresholdClean = String(claim.raw || '').replace(/^(?:<=|>=|≤|≥|<|>|at\s+most|at\s+least|max(?:imum)?|min(?:imum)?|within|up\s+to|under|below|not\s+exceed|exceed|less\s+than|more\s+than)\s*/i, '').trim();
        const canonicalValue = claim.unitGroup === 'size'
          ? claim.normalizedValue * 1024
          : claim.normalizedValue;
        const canonicalUnit = claim.unitGroup === 'size'
          ? 'bytes'
          : (claim.unitGroup === 'time' ? 'ms' : claim.unitGroup);
        const domainKind = claim.unitGroup === 'time'
          ? 'TIMEOUT_MS'
          : (claim.unitGroup === 'size' ? 'PAYLOAD_BYTES' : 'COUNT_LIMIT');

        const dedupeKey = `${comparator}:${strict ? 'S' : 'E'}:${domainKind}:${claim.unitGroup}:${canonicalValue}:${baseMeta.specPageId}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const opSymbol = comparator === 'MAX' ? (strict ? '<' : '<=') : (strict ? '>' : '>=');
        const domainLabel = domainKind === 'TIMEOUT_MS'
          ? 'Latency/timeout'
          : (domainKind === 'PAYLOAD_BYTES' ? 'Payload size' : `${claim.unitGroup.charAt(0).toUpperCase()}${claim.unitGroup.slice(1)} limit`);

        contracts.push({
          id: `CONTRACT-${contracts.length + 1}-${comparator}-${domainKind}`,
          ruleType: comparator === 'MAX' ? 'NUMERIC_CEILING' : 'NUMERIC_FLOOR',
          severity: 'HIGH',
          comparator,
          strict,
          domainKind,
          unitGroup: claim.unitGroup,
          canonicalUnit,
          thresholdCanonical: canonicalValue,
          thresholdRaw: thresholdClean,
          summary: `${domainLabel} must stay ${opSymbol} ${thresholdClean}`,
          ...baseMeta,
        });
      }

      // 3. REQUIRED_CRYPTO_VERIFY contract (merged per specPageId so pre-parse wins cleanly)
      if (CRYPTO_SPEC_RE.test(text) && (req.polarity === 'OBLIGATION' || /\bmust\b|\brequire/i.test(text))) {
        const requireBeforeParse = BEFORE_PARSE_RE.test(text);
        const existingIdx = contracts.findIndex(
          (c) => c.ruleType === 'REQUIRED_CRYPTO_VERIFY' && c.specPageId === baseMeta.specPageId
        );
        if (existingIdx >= 0) {
          if (requireBeforeParse && !contracts[existingIdx].requireBeforeParse) {
            contracts[existingIdx].requireBeforeParse = true;
            contracts[existingIdx].summary = 'Cryptographic signature/HMAC verification required strictly BEFORE JSON parsing';
          }
        } else {
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-CRYPTO-VERIFY`,
            ruleType: 'REQUIRED_CRYPTO_VERIFY',
            severity: 'CRITICAL',
            requireBeforeParse,
            summary: requireBeforeParse
              ? 'Cryptographic signature/HMAC verification required strictly BEFORE JSON parsing'
              : 'Cryptographic signature/HMAC verification required in request handlers',
            ...baseMeta,
          });
        }
      }

      // 4. NO_SECRET_LOGGING contract (active or passive voice)
      if (LOG_SECRET_ACTION_RE.test(text) && LOG_SECRET_NOUN_RE.test(text)) {
        const dedupeKey = `NO_SECRET_LOG:${baseMeta.specPageId}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-NO-SECRET-LOG`,
            ruleType: 'PROHIBITION_PATTERN',
            severity: 'HIGH',
            patternKind: 'NO_SECRET_LOG',
            summary: 'Never log raw secrets, API keys, or webhook signatures',
            ...baseMeta,
          });
        }
      }

      // 5. UNSAFE_SINK contract (prohibit eval / innerHTML / child_process / raw SQL)
      if (UNSAFE_SINK_SPEC_RE.test(text)) {
        const dedupeKey = `UNSAFE_SINK:${baseMeta.specPageId}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-UNSAFE-SINK`,
            ruleType: 'PROHIBITION_PATTERN',
            severity: 'CRITICAL',
            patternKind: 'UNSAFE_SINK',
            summary: 'Prohibit unsafe execution/injection sinks (`eval`, `innerHTML`, shell exec, raw SQL)',
            ...baseMeta,
          });
        }
      }

      // 6. TRANSPORT_HTTPS contract (HTTPS only / no plaintext http://)
      if (TRANSPORT_HTTPS_SPEC_RE.test(text)) {
        const dedupeKey = `TRANSPORT_HTTPS:${baseMeta.specPageId}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-TRANSPORT-HTTPS`,
            ruleType: 'PROHIBITION_PATTERN',
            severity: 'HIGH',
            patternKind: 'TRANSPORT_HTTPS',
            summary: 'Enforce HTTPS transport: prohibit plaintext `http://` external endpoints',
            ...baseMeta,
          });
        }
      }

      // 7. NO_WILDCARD_CORS contract
      if (CORS_WILDCARD_SPEC_RE.test(text)) {
        const dedupeKey = `NO_WILDCARD_CORS:${baseMeta.specPageId}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          contracts.push({
            id: `CONTRACT-${contracts.length + 1}-NO-WILDCARD-CORS`,
            ruleType: 'PROHIBITION_PATTERN',
            severity: 'HIGH',
            patternKind: 'NO_WILDCARD_CORS',
            summary: 'Prohibit wildcard `*` CORS `Access-Control-Allow-Origin` policies',
            ...baseMeta,
          });
        }
      }
    }
  }

  return contracts;
}

function extractAssignmentsFromCodeLine(codeNoComments) {
  const results = [];
  const declRe = /(?:^|[;{(,])\s*(?:(?:export\s+)?(?:const|let|var|final\s+\w+)\s+)?(?:[A-Za-z_$][\w$]*\s*\.\s*)*([A-Za-z_$][\w$]*)(?:\s*:\s*[A-Za-z_$][\w$<>\[\]|\s]*)?\s*(?::?=)(?!=)\s*([^;,\n]+)/g;
  for (const m of codeNoComments.matchAll(declRe)) {
    results.push({ key: m[1], rhs: m[2].trim() });
  }
  const propRe = /\b([A-Za-z_$][\w$]*)\s*:\s*([^,}\n;]+)/g;
  for (const m of codeNoComments.matchAll(propRe)) {
    const key = m[1];
    // Avoid duplicating TypeScript type annotations `const x: number = 3`
    if (/^\s*(?:number|string|boolean|any|unknown)\s*=/.test(m[2])) continue;
    results.push({ key, rhs: m[2].trim() });
  }
  return results;
}

function extractSetTimeoutDelayExpr(codeNoComments) {
  const m = codeNoComments.match(/\bsetTimeout\s*\(/);
  if (!m || m.index === undefined) return null;
  let i = m.index + m[0].length;
  let depth = 1;
  let argStart = i;
  const args = [];
  let quote = null;
  for (; i < codeNoComments.length && depth > 0; i += 1) {
    const ch = codeNoComments[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) {
        args.push(codeNoComments.slice(argStart, i).trim());
        break;
      }
    } else if (ch === ',' && depth === 1) {
      args.push(codeNoComments.slice(argStart, i).trim());
      argStart = i + 1;
    }
  }
  return args.length >= 2 ? args[1] : null;
}

function compareNumericAgainstContract(canonicalValue, contract) {
  if (contract.comparator === 'MIN') {
    return contract.strict
      ? canonicalValue <= contract.thresholdCanonical
      : canonicalValue < contract.thresholdCanonical;
  }
  return contract.strict
    ? canonicalValue >= contract.thresholdCanonical
    : canonicalValue > contract.thresholdCanonical;
}

function checkNumericLineAgainstContract(entry, contract, env, updateEnvOnly = false) {
  if (entry.isCommentOnly) return null;
  const code = entry.codeNoComments;

  const assigns = extractAssignmentsFromCodeLine(code);
  for (const { key, rhs } of assigns) {
    const evalRhs = evaluateStaticConstant(rhs, env);
    if (!key || !evalRhs) continue;

    if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && !evalRhs.explicitUnit) {
      env[key] = evalRhs.value;
    }
    if (updateEnvOnly) continue;

    const isMin = contract.comparator === 'MIN';
    const op = isMin ? (contract.strict ? '>' : '>=') : (contract.strict ? '<' : '<=');
    const bound = isMin ? 'floor' : 'ceiling';

    let domainMatch = false;
    if (contract.domainKind === 'TIMEOUT_MS') {
      domainMatch = TIME_VAR_HINT_RE.test(key) && !TIME_EXCLUDE_RE.test(key);
      // Support quoted time literal inside `limit`/config too
      if (!domainMatch && evalRhs.explicitUnit && ['ms', 's', 'min', 'h'].includes(evalRhs.explicitUnit)) {
        domainMatch = TIME_VAR_HINT_RE.test(key);
      }
    } else if (contract.domainKind === 'PAYLOAD_BYTES') {
      if (key.toLowerCase() === 'limit') {
        domainMatch = Boolean(evalRhs.explicitUnit && ['bytes', 'kb', 'mb', 'gb'].includes(evalRhs.explicitUnit))
          || (evalRhs.explicitUnit === 'min' && /['"`]\s*\d+(?:\.\d+)?\s*m\s*['"`]/i.test(entry.text))
          || BODY_PARSER_CTX_RE.test(code);
      } else {
        domainMatch = SIZE_VAR_HINT_RE.test(key) && !SIZE_EXCLUDE_RE.test(key);
      }
    } else if (contract.domainKind === 'COUNT_LIMIT') {
      domainMatch = COUNT_VAR_HINT_RE.test(key) && !TIME_VAR_HINT_RE.test(key);
      if (contract.unitGroup === 'retry' && !/retri|retry|attempt/i.test(key)) domainMatch = false;
      if (contract.unitGroup === 'request' && !/request|rate|limit/i.test(key)) domainMatch = false;
      if (contract.unitGroup === 'concurrency' && !/concurren/i.test(key)) domainMatch = false;
    }

    if (!domainMatch) continue;

    if (evalRhs.value < 0 && contract.comparator === 'MAX' && (contract.domainKind === 'TIMEOUT_MS' || contract.domainKind === 'PAYLOAD_BYTES')) {
      return {
        codeValueDisplay: `${evalRhs.value} (unbounded)`,
        mismatchDetail: `${key} is set to negative value (${evalRhs.value}), disabling the Confluence ${bound} ${op} ${contract.thresholdRaw}.`,
        suggestedFix: `Set ${key} to a non-negative value ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ${contract.canonicalUnit}).`,
      };
    }

    const unit = inferIdentifierUnit(key, contract.unitGroup, evalRhs, entry.file, entry.text);
    const conv = convertToCanonicalUnit(evalRhs.value, unit, contract.unitGroup);
    if (compareNumericAgainstContract(conv.canonicalValue, contract)) {
      return {
        codeValueDisplay: conv.display,
        mismatchDetail: `${key} evaluates to ${conv.display}, violating Confluence ${bound} ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ${contract.canonicalUnit}).`,
        suggestedFix: `Set ${key} ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ${contract.canonicalUnit}).`,
      };
    }
  }

  if (updateEnvOnly) return null;

  if (contract.domainKind === 'TIMEOUT_MS') {
    const toExpr = extractSetTimeoutDelayExpr(code);
    if (toExpr) {
      const evalTo = evaluateStaticConstant(toExpr, env);
      if (evalTo) {
        const unit = evalTo.explicitUnit || 'ms';
        const conv = convertToCanonicalUnit(evalTo.value, unit, 'time');
        const isMin = contract.comparator === 'MIN';
        const op = isMin ? (contract.strict ? '>' : '>=') : (contract.strict ? '<' : '<=');
        if (compareNumericAgainstContract(conv.canonicalValue, contract)) {
          const action = isMin ? 'Increase' : 'Reduce';
          const breachVerb = isMin ? 'falling below Confluence floor' : 'exceeding Confluence cap';
          return {
            codeValueDisplay: conv.display,
            mismatchDetail: `setTimeout delay evaluates to ${conv.display}, ${breachVerb} ${contract.thresholdRaw}.`,
            suggestedFix: `${action} timeout delay to ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ms).`,
          };
        }
      }
    }
  }

  return null;
}

function detectWriteMethodViolation(entry) {
  if (entry.isCommentOnly || entry.isImportOrExport) return null;
  const codeNoStr = entry.codeNoCommentsOrStrings;
  const codeRawStr = entry.codeNoComments;

  const isOutboundClient = OUTBOUND_HTTP_CALL_RE.test(codeNoStr) && !/(?:router|app|server)\s*\.\s*(?:get|post|put|patch|delete)/i.test(codeNoStr);
  if (isOutboundClient) return null;

  const routeMatch = codeNoStr.match(WRITE_ROUTE_CALL_RE)
    || codeNoStr.match(ROUTE_CHAIN_CALL_RE)
    || codeNoStr.match(NEXT_ROUTE_EXPORT_RE)
    || codeNoStr.match(SPRING_MAPPING_RE)
    || codeNoStr.match(GO_METHOD_RE)
    || codeRawStr.match(FLASK_ROUTE_METHODS_RE);
  if (routeMatch) return routeMatch[1].toUpperCase();

  const genericRouteMatch = codeNoStr.match(/\b([A-Za-z_$][\w$]*)\s*\.\s*(post|put|patch|delete)\s*\(/i);
  if (genericRouteMatch && !/\b(?:fetch|axios|http|https|client|got|superagent|requests|urllib|console|logger|res|reply)\b/i.test(genericRouteMatch[1])) {
    const argSnippet = codeRawStr.slice(codeRawStr.indexOf(genericRouteMatch[0]) + genericRouteMatch[0].length);
    if (/^\s*['"`/]/.test(argSnippet) || /['"`]\s*\//.test(argSnippet.slice(0, 48))) {
      return genericRouteMatch[2].toUpperCase();
    }
  }

  const methodMatch = codeRawStr.match(METHOD_ASSIGN_RE);
  if (methodMatch && WRITE_METHOD_NAMES.has(methodMatch[1].toLowerCase())) {
    return methodMatch[1].toUpperCase();
  }
  return null;
}

function segmentFileHandlers(activeEntries) {
  const segments = [];
  let current = [];
  const handlerStartRe = /(?:^|\s)(?:(?:export\s+)?(?:async\s+)?function\s+\w+|(?:[A-Za-z_$][\w$]*\s*\.\s*(?:get|post|put|patch|delete)\s*\()|@(?:app|bp|router)\.|@\w+Mapping|func\s+\w+\(|(?:async\s+)?def\s+\w+\()/;
  for (const e of activeEntries) {
    if (current.length > 0 && handlerStartRe.test(e.codeNoCommentsOrStrings)) {
      segments.push(current);
      current = [e];
    } else {
      current.push(e);
    }
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

function findCryptoCallIndex(codeNoStrings) {
  const m1 = codeNoStrings.match(CRYPTO_CALL_RE);
  const m2 = codeNoStrings.match(CRYPTO_MIDDLEWARE_RE);
  const idx1 = m1 ? (m1.index ?? 0) : Infinity;
  const idx2 = m2 ? (m2.index ?? 0) : Infinity;
  const idx = Math.min(idx1, idx2);
  return Number.isFinite(idx) ? idx : -1;
}

function findJsonParseIndex(codeNoStrings) {
  const m = codeNoStrings.match(JSON_PARSE_CALL_RE);
  return m ? (m.index ?? 0) : -1;
}

/**
 * Verifies a code snippet or unified git diff against Confluence spec contracts,
 * active Jira spec drift findings, and upstream blocker dependencies.
 */
export function verifyPatchAgainstSpec({
  issueContext,
  confluenceSpecs = [],
  inaccessibleSpecs = [],
  blockerGraph = { unresolvedBlockers: [], stalledBlockers: [], cyclesDetected: [] },
  codeSnippetOrDiff = '',
  nowMs = Date.now(),
}) {
  if (!String(codeSnippetOrDiff || '').trim()) {
    throw new Error('codeSnippetOrDiff must contain at least one added or non-empty line.');
  }

  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const parsed = parsePatchWithContext(codeSnippetOrDiff);
  if (!parsed.deletionOnly && parsed.added.length === 0) {
    throw new Error('codeSnippetOrDiff must contain at least one added or non-empty line.');
  }

  const addedLines = buildSanitizedEntries(parsed.added);
  const report = analyzeSpecDrift({ issueContext, confluenceSpecs, inaccessibleSpecs, blockerGraph, nowMs: safeNowMs });
  const compiledContracts = compileSpecContracts(confluenceSpecs);
  const codeViolations = [];
  const violatedContractIds = new Set();

  for (const contract of compiledContracts) {
    let contractHits = 0;

    if (contract.ruleType === 'NO_MUTATION') {
      for (const entry of addedLines) {
        const writeMethod = detectWriteMethodViolation(entry);
        if (writeMethod) {
          violatedContractIds.add(contract.id);
          codeViolations.push({
            contractId: contract.id,
            ruleType: contract.ruleType,
            severity: contract.severity,
            title: `Write Handler Violation (${writeMethod} Route Introduced)`,
            specTitle: contract.specTitle,
            specPageId: contract.specPageId,
            specUrl: contract.specUrl,
            specSection: contract.specSection,
            specQuote: contract.specQuote,
            diffFile: entry.file,
            diffLine: entry.line,
            codeLine: normalizeSpace(entry.text).slice(0, 180),
            mismatchDetail: `Added ${writeMethod} route/method violates read-only endpoint prohibition in Confluence specification.`,
            suggestedFix: 'Remove HTTP write route/method and expose a strictly read-only GET handler.',
          });
          contractHits += 1;
          if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
        }
      }
      continue;
    }

    if (contract.ruleType === 'NUMERIC_CEILING' || contract.ruleType === 'NUMERIC_FLOOR') {
      const envByFile = new Map();
      const op = contract.comparator === 'MIN'
        ? (contract.strict ? '>' : '>=')
        : (contract.strict ? '<' : '<=');
      const kindLabel = contract.domainKind === 'TIMEOUT_MS'
        ? 'Timeout'
        : (contract.domainKind === 'PAYLOAD_BYTES' ? 'Payload' : `${contract.unitGroup.charAt(0).toUpperCase()}${contract.unitGroup.slice(1)}`);
      const breachNoun = contract.comparator === 'MIN'
        ? 'Floor Breach'
        : (contract.domainKind === 'TIMEOUT_MS' ? 'Budget Breach' : 'Ceiling Breach');

      for (const [fileName, ctxEntries] of parsed.contextByFile.entries()) {
        const env = Object.create(null);
        envByFile.set(fileName, env);
        for (const ctx of buildSanitizedEntries(ctxEntries)) {
          checkNumericLineAgainstContract(ctx, contract, env, true);
        }
      }

      for (const entry of addedLines) {
        let env = envByFile.get(entry.file);
        if (!env) {
          env = Object.create(null);
          envByFile.set(entry.file, env);
        }
        const hit = checkNumericLineAgainstContract(entry, contract, env, false);
        if (hit) {
          violatedContractIds.add(contract.id);
          codeViolations.push({
            contractId: contract.id,
            ruleType: contract.ruleType,
            severity: contract.severity,
            title: `${kindLabel} ${breachNoun} (Expected ${op} ${contract.thresholdRaw})`,
            specTitle: contract.specTitle,
            specPageId: contract.specPageId,
            specUrl: contract.specUrl,
            specSection: contract.specSection,
            specQuote: contract.specQuote,
            diffFile: entry.file,
            diffLine: entry.line,
            codeLine: normalizeSpace(entry.text).slice(0, 180),
            mismatchDetail: hit.mismatchDetail,
            suggestedFix: hit.suggestedFix,
          });
          contractHits += 1;
          if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
        }
      }
      continue;
    }

    if (contract.ruleType === 'REQUIRED_CRYPTO_VERIFY') {
      const linesByFile = new Map();
      for (const entry of addedLines) {
        if (!linesByFile.has(entry.file)) linesByFile.set(entry.file, []);
        linesByFile.get(entry.file).push(entry);
      }

      for (const [fileName, fileEntries] of linesByFile.entries()) {
        const activeEntries = fileEntries.filter((e) => !e.isCommentOnly && !e.isImportOrExport);
        const bypassEntry = activeEntries.find((e) => AUTH_BYPASS_RE.test(e.codeNoComments));
        if (bypassEntry) {
          violatedContractIds.add(contract.id);
          codeViolations.push({
            contractId: contract.id,
            ruleType: contract.ruleType,
            severity: 'CRITICAL',
            title: 'Cryptographic Verification Disabled or Bypassed',
            specTitle: contract.specTitle,
            specPageId: contract.specPageId,
            specUrl: contract.specUrl,
            specSection: contract.specSection,
            specQuote: contract.specQuote,
            diffFile: fileName,
            diffLine: bypassEntry.line,
            codeLine: normalizeSpace(bypassEntry.text).slice(0, 180),
            mismatchDetail: 'Patch explicitly skips or disables signature validation required by specification.',
            suggestedFix: 'Enforce timing-safe HMAC-SHA256 verification before reading JSON body.',
          });
          continue;
        }

        const rawContext = buildSanitizedEntries(parsed.contextByFile.get(fileName) || []).filter(
          (e) => !e.isCommentOnly && !e.isImportOrExport
        );
        const fileLooksLikeHandler = WEBHOOK_FILE_HINT_RE.test(fileName)
          || activeEntries.some((e) => WEBHOOK_HANDLER_CODE_RE.test(e.codeNoCommentsOrStrings) && !/\bconfig|env|manifest\b/i.test(fileName))
          || activeEntries.some((e) => JSON_PARSE_CALL_RE.test(e.codeNoCommentsOrStrings) && /\b(?:rawBody|req\.body|request\.body|webhook|payload)\b/i.test(e.codeNoCommentsOrStrings));
        if (!fileLooksLikeHandler) continue;

        const segments = segmentFileHandlers(activeEntries);
        // Track file-scope body-parser middleware (`app.use(express.json())`) applied before handlers
        let fileMiddlewareParseHit = null;
        for (const e of activeEntries) {
          if (/\b(?:app|router|server)\s*\.\s*use\s*\([^)]*(?:express\.json|bodyParser\.json)/.test(e.codeNoCommentsOrStrings)) {
            fileMiddlewareParseHit = { entry: e, idx: findJsonParseIndex(e.codeNoCommentsOrStrings) };
            break;
          }
          if (findCryptoCallIndex(e.codeNoCommentsOrStrings) >= 0) break;
        }
        for (const seg of segments) {
          const touchesHandlerOrJson = seg.some((e) => WEBHOOK_HANDLER_CODE_RE.test(e.codeNoCommentsOrStrings));
          if (!touchesHandlerOrJson) continue;

          const contextVerify = rawContext.find((e) => findCryptoCallIndex(e.codeNoCommentsOrStrings) >= 0);
          let parseHit = null;
          let verifyHit = null;

          for (const e of seg) {
            const pIdx = findJsonParseIndex(e.codeNoCommentsOrStrings);
            const vIdx = findCryptoCallIndex(e.codeNoCommentsOrStrings);
            if (pIdx >= 0 && !parseHit) parseHit = { entry: e, idx: pIdx };
            if (vIdx >= 0 && !verifyHit) verifyHit = { entry: e, idx: vIdx };
          }
          if (!parseHit && fileMiddlewareParseHit && fileMiddlewareParseHit.entry.line < seg[0].line) {
            parseHit = fileMiddlewareParseHit;
          }

          if (!verifyHit && contextVerify) {
            verifyHit = { entry: contextVerify, idx: findCryptoCallIndex(contextVerify.codeNoCommentsOrStrings), fromContext: true };
          }

          if (!verifyHit) {
            const targetEntry = parseHit?.entry || seg.find((e) => WEBHOOK_HANDLER_CODE_RE.test(e.codeNoCommentsOrStrings)) || seg[0];
            violatedContractIds.add(contract.id);
            codeViolations.push({
              contractId: contract.id,
              ruleType: contract.ruleType,
              severity: 'CRITICAL',
              title: 'Missing HMAC-SHA256 Signature Verification',
              specTitle: contract.specTitle,
              specPageId: contract.specPageId,
              specUrl: contract.specUrl,
              specSection: contract.specSection,
              specQuote: contract.specQuote,
              diffFile: fileName,
              diffLine: targetEntry.line,
              codeLine: normalizeSpace(targetEntry.text).slice(0, 180),
              mismatchDetail: 'Handler/JSON parsing code added without HMAC-SHA256 signature verification (`createHmac` / `timingSafeEqual` / `verifyHmac*`).',
              suggestedFix: 'Verify `X-Hub-Signature-256` with `timingSafeEqual` on `rawBody` strictly BEFORE `JSON.parse`.',
            });
            contractHits += 1;
            if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
            continue;
          }

          const parsePrecedesVerify = !verifyHit.fromContext
            && parseHit
            && (parseHit.entry.line < verifyHit.entry.line
              || (parseHit.entry.line === verifyHit.entry.line && parseHit.idx < verifyHit.idx));
          if (contract.requireBeforeParse && parsePrecedesVerify) {
            violatedContractIds.add(contract.id);
            codeViolations.push({
              contractId: contract.id,
              ruleType: contract.ruleType,
              severity: 'HIGH',
              title: 'JSON Parsed Before HMAC Signature Verification',
              specTitle: contract.specTitle,
              specPageId: contract.specPageId,
              specUrl: contract.specUrl,
              specSection: contract.specSection,
              specQuote: contract.specQuote,
              diffFile: fileName,
              diffLine: parseHit.entry.line,
              codeLine: normalizeSpace(parseHit.entry.text).slice(0, 180),
              mismatchDetail: `JSON parsing occurs at line ${parseHit.entry.line} before signature check at line ${verifyHit.entry.line}.`,
              suggestedFix: `Move ${normalizeSpace(verifyHit.entry.text).slice(0, 64)} above line ${parseHit.entry.line}.`,
            });
            contractHits += 1;
            if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
          }
        }
        if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
      }
      continue;
    }

    if (contract.ruleType === 'PROHIBITION_PATTERN') {
      for (const entry of addedLines) {
        if (entry.isCommentOnly || entry.isImportOrExport) continue;

        if (contract.patternKind === 'NO_SECRET_LOG') {
          const mLog = entry.codeNoCommentsOrStrings.match(LOG_CALL_RE);
          if (mLog) {
            const afterLog = entry.codeNoCommentsOrStrings.slice(mLog.index ?? 0);
            if (SECRET_IDENT_RE.test(afterLog)) {
              violatedContractIds.add(contract.id);
              codeViolations.push({
                contractId: contract.id,
                ruleType: contract.ruleType,
                severity: contract.severity,
                title: 'Prohibited Secret/Credential Logging',
                specTitle: contract.specTitle,
                specPageId: contract.specPageId,
                specUrl: contract.specUrl,
                specSection: contract.specSection,
                specQuote: contract.specQuote,
                diffFile: entry.file,
                diffLine: entry.line,
                codeLine: normalizeSpace(entry.text).slice(0, 180),
                mismatchDetail: 'Added logging statement references secret/token/signature identifier.',
                suggestedFix: 'Redact secrets or log non-sensitive request metadata (e.g. delivery ID) only.',
              });
              contractHits += 1;
            }
          }
        } else if (contract.patternKind === 'UNSAFE_SINK') {
          const codeNoStr = entry.codeNoCommentsOrStrings;
          const unsafeMatch = codeNoStr.match(/\b(?:eval|Function)\s*\(/)
            || codeNoStr.match(/\.innerHTML\s*=|\bdangerouslySetInnerHTML\b/)
            || codeNoStr.match(/\b(?:execSync|spawnSync|execFileSync)\s*\(|\b(?:child_process|cp|shelljs|os|subprocess)\.(?:exec|spawn|system|popen)\s*\(|(?<![.\w$])exec\s*\(/)
            || (/(?:\bSELECT\s+[^;\n]*\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\s+[A-Za-z_"`\[]+\s+SET\b|\bDELETE\s+FROM\b)/i.test(entry.codeNoComments) && /(\$\{|['"`]\s*\+\s*[A-Za-z_$(]|[A-Za-z_$)]\s*\+\s*['"`])/.test(entry.codeNoComments));
          if (unsafeMatch) {
            violatedContractIds.add(contract.id);
            codeViolations.push({
              contractId: contract.id,
              ruleType: contract.ruleType,
              severity: contract.severity,
              title: 'Unsafe Code Execution / Injection Sink Detected',
              specTitle: contract.specTitle,
              specPageId: contract.specPageId,
              specUrl: contract.specUrl,
              specSection: contract.specSection,
              specQuote: contract.specQuote,
              diffFile: entry.file,
              diffLine: entry.line,
              codeLine: normalizeSpace(entry.text).slice(0, 180),
              mismatchDetail: 'Patch introduces dynamic code execution, DOM HTML injection, shell exec, or unparameterized SQL.',
              suggestedFix: 'Use safe structured parsing, textContent, execFile arg arrays, or parameterized SQL queries.',
            });
            contractHits += 1;
          }
        } else if (contract.patternKind === 'TRANSPORT_HTTPS') {
          const httpMatches = entry.codeNoComments.match(/http:\/\/[^\s'"`)]+/gi) || [];
          const badUrl = httpMatches.find((u) => !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|www\.w3\.org\/)/i.test(u));
          if (badUrl) {
            violatedContractIds.add(contract.id);
            codeViolations.push({
              contractId: contract.id,
              ruleType: contract.ruleType,
              severity: contract.severity,
              title: 'Plaintext HTTP Transport Prohibited',
              specTitle: contract.specTitle,
              specPageId: contract.specPageId,
              specUrl: contract.specUrl,
              specSection: contract.specSection,
              specQuote: contract.specQuote,
              diffFile: entry.file,
              diffLine: entry.line,
              codeLine: normalizeSpace(entry.text).slice(0, 180),
              mismatchDetail: `Added plaintext external endpoint "${badUrl}" violates HTTPS-only requirement.`,
              suggestedFix: 'Upgrade transport URL scheme from `http://` to `https://`.',
            });
            contractHits += 1;
          }
        } else if (contract.patternKind === 'NO_WILDCARD_CORS') {
          const corsHit = /\borigin\s*:\s*['"]\*['"]|['"]Access-Control-Allow-Origin['"]\s*[,:=]\s*['"]\*['"]/i.test(entry.codeNoComments);
          if (corsHit) {
            violatedContractIds.add(contract.id);
            codeViolations.push({
              contractId: contract.id,
              ruleType: contract.ruleType,
              severity: contract.severity,
              title: 'Wildcard CORS Origin Prohibited',
              specTitle: contract.specTitle,
              specPageId: contract.specPageId,
              specUrl: contract.specUrl,
              specSection: contract.specSection,
              specQuote: contract.specQuote,
              diffFile: entry.file,
              diffLine: entry.line,
              codeLine: normalizeSpace(entry.text).slice(0, 180),
              mismatchDetail: 'Wildcard `*` CORS origin violates explicit origin allowlist policy.',
              suggestedFix: 'Replace `*` with an explicit allowlisted origin list.',
            });
            contractHits += 1;
          }
        }

        if (contractHits >= MAX_VIOLATIONS_PER_CONTRACT) break;
      }
    }
  }

  const passedContracts = compiledContracts
    .filter((c) => !violatedContractIds.has(c.id))
    .map((c) => ({
      id: c.id,
      ruleType: c.ruleType,
      severity: c.severity,
      summary: c.summary,
      specTitle: c.specTitle,
      specSection: c.specSection,
      specPageId: c.specPageId,
    }));

  const penalty = codeViolations.reduce((sum, v) => {
    if (v.severity === 'CRITICAL') return sum + 35;
    if (v.severity === 'HIGH') return sum + 25;
    return sum + 15;
  }, 0);
  let codeComplianceScore = compiledContracts.length === 0 ? 0 : Math.max(0, 100 - penalty);

  let shipVerdict = 'APPROVE_TO_SHIP';
  if (codeViolations.some((v) => v.severity === 'CRITICAL' || v.severity === 'HIGH') || (codeViolations.length > 0 && codeComplianceScore < 80)) {
    shipVerdict = 'BLOCK_DO_NOT_SHIP';
  } else if (codeViolations.length > 0 || compiledContracts.length === 0) {
    shipVerdict = 'WARN_REVIEW_DRIFT';
  }

  let truncationWarning = null;
  if (parsed.truncated) {
    truncationWarning = 'Patch exceeded 64 KB scan limit; unscanned tail cannot be auto-approved. Split the diff or verify remaining files separately.';
    codeComplianceScore = Math.min(codeComplianceScore, 75);
    if (shipVerdict === 'APPROVE_TO_SHIP') {
      shipVerdict = 'WARN_REVIEW_DRIFT';
    }
  }

  const unresolved = (blockerGraph?.unresolvedBlockers || []).map((b) => ({
    key: b.key,
    summary: b.summary,
    status: b.status,
    assignee: b.assignee,
    stalledDays: b.stalledDays,
    depth: b.depth,
  }));
  const hasUnresolvedBlockers = unresolved.length > 0;
  const ticketReadinessWarning = (shipVerdict === 'APPROVE_TO_SHIP' && compiledContracts.length > 0 && (hasUnresolvedBlockers || report.driftScore > 0))
    ? `Code patch satisfies all ${compiledContracts.length} compiled spec rule(s), but Jira issue ${issueContext.key} still has ${unresolved.length} unresolved blocker(s) and ${report.driftScore}/100 ticket drift.`
    : null;

  return {
    issueKey: issueContext.key,
    issueSummary: issueContext.summary,
    shipVerdict,
    codeComplianceScore,
    specDriftScore: report.driftScore,
    hasUnresolvedBlockers,
    ticketReadinessWarning,
    compiledContracts,
    passedContracts,
    codeViolations,
    unresolvedBlockers: unresolved,
    specDriftSummary: {
      readinessStatus: report.readinessStatus,
      driftScore: report.driftScore,
      specsAnalyzed: report.specsAnalyzed,
      findingCounts: report.findingCounts,
      findings: report.findings,
    },
    analyzedLinesCount: addedLines.length,
    analyzedFiles: Array.from(new Set(addedLines.map((l) => l.file))),
    truncated: parsed.truncated,
    truncationWarning,
    deletionOnly: parsed.deletionOnly,
    analyzedAtUtc: new Date(safeNowMs).toISOString(),
    readOnly: true,
  };
}
