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

const WRITE_METHOD_NAMES = new Set(['post', 'put', 'patch', 'delete']);
const READ_ONLY_HINT_RE = /read[-\s]?only|without\s+(?:post|put|patch|delete|write)|prohibit|must\s+not\s+(?:mutate|modify|write|expose\s+write)|no\s+(?:post|put|patch|delete)\s+write/i;
const ENDPOINT_HINT_RE = /\b(?:endpoint|endpoints|route|routes|handler|handlers|api|status|webhook|http|method|write)\b/i;

const CRYPTO_SPEC_RE = /\b(?:hmac|sha-?256|sha-?512|signature|signatures|timingSafeEqual|webhook\s+secret|jwt|oauth|verify|validate|authenticate)\b/i;
const BEFORE_PARSE_RE = /\bbefore\s+(?:parsing|json|processing|handling|decoding|reading)\b/i;

const FLOOR_HINT_RE = /(?:>=|\bmin(?:imum)?\b|\bat\s+least\b)/i;
const CEILING_HINT_RE = /(?:<=|<|\bmax(?:imum)?\b|\bat\s+most\b|\bwithin\b|\bup\s+to\b|\bmust\s+not\s+exceed\b|\bnot\s+exceed\b|\bno\s+more\s+than\b|\bunder\b|\bstay\s*<=|\blimit\b|\bcap\b|\bceiling\b|\bbudget\b|\btimeout\b)/i;

const LOG_SECRET_SPEC_RE = /\b(?:never|must\s+not|do\s+not|prohibit\w*)\b.*\b(?:log|print|expose|leak)\b.*\b(?:secret|secrets|token|tokens|key|keys|password|passwords|credential|credentials|signature)\b/i;

const TIME_VAR_HINT_RE = /(?:timeout|retry|delay|ttl|latency|duration|backoff|wait|deadline|interval|window)/i;
const SIZE_VAR_HINT_RE = /(?:payload|body|limit|maxbytes|max_bytes|maxpayload|max_payload|size|contentlength|content_length|buffer)/i;

const WRITE_ROUTE_CALL_RE = /\b(?:app|router|server|fastify)\s*\.\s*(post|put|patch|delete)\s*\(/i;
const SET_TIMEOUT_RE = /\bsetTimeout\s*\([^,]+,\s*([^)]+)\)/i;
const LIMIT_OPTION_RE = /\blimit\s*:\s*([^,}\n]+)/i;
const ASSIGN_RE = /(?:^(?:\s*(?:export\s+)?(?:const|let|var)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*([^;\n]+))|(?:([A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*([^,}\n]+))/;
const METHOD_ASSIGN_RE = /\bmethod\s*[:=]\s*['"`]([A-Za-z]+)['"`]/i;

const CRYPTO_CODE_PRESENT_RE = /\b(?:createHmac|timingSafeEqual|verifyHmac|verifyHmacSha256|verifyWebhookSignature|verifySignature|checkSignature|hmac|sha256|sha-256)\b/i;
const JSON_PARSE_CALL_RE = /\b(?:JSON\.parse|req\.json|request\.json|express\.json|bodyParser\.json)\b/;
const WEBHOOK_HANDLER_CODE_RE = /\b(?:JSON\.parse|req\.rawBody|req\.body|request\.body|handleWebhook|webhookHandler|router\.(?:get|post|put|patch|delete)|app\.(?:get|post|put|patch|delete))\b/i;
const AUTH_BYPASS_RE = /(?:skip(?:Webhook|Hmac|Sig\w*|Verify\w*|Auth\w*)|disable(?:Verify\w*|Hmac|Auth\w*)|verify(?:Hmac|Signature)\s*[:=]\s*false)/i;
const CONSOLE_SECRET_RE = /\bconsole\.(?:log|info|debug|warn|error)\s*\([^)]*(?:secret|apiKey|privateKey|webhookSecret|password|token|authorization)\b/i;

/**
 * Strips inline JS/Python comments cleanly when evaluating assignment expressions.
 */
function stripInlineComment(expr) {
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    const next = expr[i + 1];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (!inDouble && !inBacktick && ch === "'") inSingle = !inSingle;
    else if (!inSingle && !inBacktick && ch === '"') inDouble = !inDouble;
    else if (!inSingle && !inDouble && ch === '`') inBacktick = !inBacktick;
    else if (!inSingle && !inDouble && !inBacktick) {
      if ((ch === '/' && next === '/') || ch === '#') {
        return expr.slice(0, i).trim();
      }
    }
  }
  return expr.trim();
}

/**
 * Parses unified git diff hunks (`+++ b/...`, `@@ -a,b +c,d @@`, `+line`) or raw pasted code snippets.
 * Returns normalized `{ file, line, text }` records for every added/provided line.
 */
export function parsePatchAddedLines(codeSnippetOrDiff) {
  const raw = String(codeSnippetOrDiff || '').slice(0, MAX_PATCH_CHARS);
  if (!raw.trim()) return [];

  const normalized = raw.replace(/\r\n/g, '\n');
  const isUnifiedDiff = /^(?:diff --git |---\s+\S|\+\+\+\s+\S|@@\s+-\d+)/m.test(normalized);
  const lines = normalized.split('\n');
  const added = [];

  if (!isUnifiedDiff) {
    let currentFile = 'snippet.js';
    const firstFileHint = lines[0]?.match(/^(?:\/\/|#)\s*file:\s*([^\s]+)\s*$/i);
    if (firstFileHint) currentFile = firstFileHint[1];

    const bodyLines = firstFileHint ? lines.slice(1) : lines;
    const looksLikePartialDiff = bodyLines.some((l) => /^\+\s*[A-Za-z_$/#'"{(\[]/.test(l))
      && bodyLines.every((l) => !l.trim() || /^[+-]/.test(l) || /^\s{2,}/.test(l));

    let lineNum = 0;
    lines.forEach((lineText, idx) => {
      if (idx === 0 && firstFileHint) return;
      if (looksLikePartialDiff && lineText.startsWith('-')) return;
      lineNum += 1;
      const cleanLine = looksLikePartialDiff && lineText.startsWith('+')
        ? lineText.slice(1)
        : lineText;
      added.push({
        file: currentFile,
        line: firstFileHint ? idx + 1 : lineNum,
        text: cleanLine,
      });
    });
    return added;
  }

  let currentFile = 'patch.js';
  let currentNewLine = 1;
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/.+? b\/(.+)$/);
      if (m) currentFile = m[1].trim();
      inHunk = false;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      if (target && target !== '/dev/null') {
        currentFile = target.startsWith('b/') ? target.slice(2) : target;
      }
      continue;
    }
    if (line.startsWith('--- ')) {
      continue;
    }
    if (line.startsWith('@@ ')) {
      const m = line.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
      currentNewLine = m ? Number.parseInt(m[1], 10) : 1;
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;

    if (line.startsWith('+')) {
      added.push({
        file: currentFile,
        line: currentNewLine,
        text: line.slice(1),
      });
      currentNewLine += 1;
    } else if (line.startsWith('-')) {
      // Removed lines do not advance the target file line number.
    } else if (!line.startsWith('\\')) {
      currentNewLine += 1;
    }
  }

  return added;
}

/**
 * Evaluates a static quoted duration/size string like `'30s'`, `'5000ms'`, `'2mb'`, `'256 KB'`.
 */
function parseQuotedUnitValue(rawExpr) {
  const clean = stripInlineComment(String(rawExpr || ''));
  const m = clean.match(/^['"`]\s*(\d+(?:\.\d+)?)\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|m|min|mins|minutes?|kb|mb|gb|b|bytes?)?\s*['"`]$/i);
  if (!m) return null;
  const val = Number.parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || '').toLowerCase();
  return { value: val, explicitUnit: normalizeUnitAlias(unit) };
}

function normalizeUnitAlias(unitRaw) {
  const u = String(unitRaw || '').toLowerCase().trim();
  if (!u) return null;
  if (/^(ms|msecs?|milliseconds?)$/.test(u)) return 'ms';
  if (/^(s|secs?|seconds?)$/.test(u)) return 's';
  if (/^(m|min|mins|minutes?)$/.test(u)) return 'min';
  if (/^(h|hr|hrs|hours?)$/.test(u)) return 'h';
  if (/^(b|bytes?)$/.test(u)) return 'bytes';
  if (u === 'kb') return 'kb';
  if (u === 'mb') return 'mb';
  if (u === 'gb') return 'gb';
  return null;
}

/**
 * Evaluates simple static numeric constant expressions (`30 * 1000`, `256 * 1024`, `30_000`, `2 * KB`)
 * using a recursive descent parser with zero `eval` / `Function` calls.
 */
export function evaluateStaticConstant(expr, env = Object.create(null)) {
  const cleaned = stripInlineComment(String(expr || ''));
  if (!cleaned || cleaned.length > 160) return null;

  const quoted = parseQuotedUnitValue(cleaned);
  if (quoted) return quoted;

  // Tokenize numbers (including 30_000), identifiers, operators (+ - * /), parentheses
  const tokens = [];
  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[+\-*/()]/.test(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(cleaned[i + 1] || ''))) {
      let j = i;
      while (j < cleaned.length && /[\d._]/.test(cleaned[j])) j += 1;
      const numStr = cleaned.slice(i, j).replace(/_/g, '');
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
    let left = parseFactor(depth + 1);
    if (left === null) return null;
    while (pos < tokens.length && tokens[pos].type === 'op' && (tokens[pos].value === '*' || tokens[pos].value === '/')) {
      const op = tokens[pos].value;
      pos += 1;
      const right = parseFactor(depth + 1);
      if (right === null || (op === '/' && right === 0)) return null;
      left = op === '*' ? left * right : left / right;
    }
    return Number.isFinite(left) ? left : null;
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
      const v = parseExpr(depth + 1);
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

  const result = parseExpr(0);
  if (result === null || pos !== tokens.length) return null;
  return { value: result, explicitUnit: null };
}

function inferIdentifierUnit(identifier, unitGroup, evaluated, fileName, lineText) {
  if (evaluated?.explicitUnit) return evaluated.explicitUnit;
  const id = String(identifier || '');

  if (unitGroup === 'time') {
    if (/(?:_ms|ms|millis|milliseconds)$/i.test(id)) return 'ms';
    if (/(?:_sec|_secs|_s|sec|secs|seconds)$/i.test(id)) return 's';
    if (/(?:_min|_mins|min|mins|minutes)$/i.test(id)) return 'min';
    const inlineCommentUnit = lineText.match(/(?:\/\/|#)\s*\d+(?:\.\d+)?\s*(ms|msecs?|milliseconds?|s|secs?|seconds?|min|mins|minutes?)\b/i);
    if (inlineCommentUnit) return normalizeUnitAlias(inlineCommentUnit[1]) || 'ms';
    if (/\.py$/i.test(fileName || '')) return 's';
    return 'ms';
  }

  if (unitGroup === 'size') {
    if (/(?:_bytes|bytes|byte)$/i.test(id)) return 'bytes';
    if (/(?:_kb|kb)$/i.test(id)) return 'kb';
    if (/(?:_mb|mb)$/i.test(id)) return 'mb';
    if (/(?:_gb|gb)$/i.test(id)) return 'gb';
    const inlineCommentUnit = lineText.match(/(?:\/\/|#)\s*\d+(?:\.\d+)?\s*(bytes?|kb|mb|gb)\b/i);
    if (inlineCommentUnit) return normalizeUnitAlias(inlineCommentUnit[1]) || 'bytes';
    return evaluated.value >= 1024 ? 'bytes' : 'kb';
  }

  return null;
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

  return { canonicalValue: value, canonicalUnit: unit || 'count', display: `${value} ${unit || ''}`.trim() };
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

      // 1. NO_MUTATION contract: strictly read-only endpoints / write handler prohibition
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

      // 2. NUMERIC_CEILING / NUMERIC_FLOOR contracts (time in ms, size in bytes, retry/rate counts)
      for (const claim of req.numericClaims || []) {
        if (claim.unitGroup !== 'time' && claim.unitGroup !== 'size') continue;
        const isFloor = FLOOR_HINT_RE.test(text) && !CEILING_HINT_RE.test(text);
        const isCeiling = CEILING_HINT_RE.test(text) || req.polarity === 'PROHIBITION' || Boolean(claim.operator);
        if (!isFloor && !isCeiling) continue;

        const comparator = isFloor ? 'MIN' : 'MAX';
        const thresholdClean = String(claim.raw || '').replace(/^(?:<=|>=|<|>|at\s+most|at\s+least|max(?:imum)?|min(?:imum)?|within|up\s+to)\s*/i, '').trim();
        const canonicalValue = claim.unitGroup === 'size'
          ? claim.normalizedValue * 1024
          : claim.normalizedValue;
        const canonicalUnit = claim.unitGroup === 'size' ? 'bytes' : 'ms';
        const domainKind = claim.unitGroup === 'time' ? 'TIMEOUT_MS' : 'PAYLOAD_BYTES';

        const dedupeKey = `${comparator}:${claim.unitGroup}:${canonicalValue}:${baseMeta.specPageId}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        contracts.push({
          id: `CONTRACT-${contracts.length + 1}-${comparator}-${domainKind === 'TIMEOUT_MS' ? 'TIME' : 'SIZE'}`,
          ruleType: comparator === 'MAX' ? 'NUMERIC_CEILING' : 'NUMERIC_FLOOR',
          severity: 'HIGH',
          comparator,
          domainKind,
          unitGroup: claim.unitGroup,
          canonicalUnit,
          thresholdCanonical: canonicalValue,
          thresholdRaw: thresholdClean,
          summary: `${domainKind === 'TIMEOUT_MS' ? 'Latency/timeout' : 'Payload size'} must stay ${comparator === 'MAX' ? '<=' : '>='} ${thresholdClean}`,
          ...baseMeta,
        });
      }

      // 3. REQUIRED_CRYPTO_VERIFY contract: HMAC/SHA-256/signature validation (and pre-JSON-parse ordering)
      if (CRYPTO_SPEC_RE.test(text) && (req.polarity === 'OBLIGATION' || /\bmust\b|\brequire/i.test(text))) {
        const requireBeforeParse = BEFORE_PARSE_RE.test(text);
        const dedupeKey = `CRYPTO:${baseMeta.specPageId}:${requireBeforeParse ? 'BEFORE' : 'ANY'}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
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

      // 4. NO_SECRET_LOGGING contract
      if (LOG_SECRET_SPEC_RE.test(text)) {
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
    }
  }

  return contracts;
}

function checkNumericLineAgainstContract(entry, contract, env) {
  const line = entry.text;
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) {
    return null;
  }

  // Update environment with any simple assignment on this line so subsequent lines resolve references
  const assignMatch = line.match(ASSIGN_RE);
  if (assignMatch) {
    const key = assignMatch[1] || assignMatch[3];
    const rhs = assignMatch[2] || assignMatch[4];
    const evalRhs = evaluateStaticConstant(rhs, env);
    if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && evalRhs && !evalRhs.explicitUnit) {
      env[key] = evalRhs.value;
    }

    if (key && evalRhs) {
      const domainMatch = contract.unitGroup === 'time'
        ? TIME_VAR_HINT_RE.test(key)
        : SIZE_VAR_HINT_RE.test(key);
      if (domainMatch) {
        const unit = inferIdentifierUnit(key, contract.unitGroup, evalRhs, entry.file, line);
        const conv = convertToCanonicalUnit(evalRhs.value, unit, contract.unitGroup);
        const isMin = contract.comparator === 'MIN';
        const op = isMin ? '>=' : '<=';
        const bound = isMin ? 'floor' : 'ceiling';
        const violated = isMin
          ? conv.canonicalValue < contract.thresholdCanonical
          : conv.canonicalValue > contract.thresholdCanonical;

        if (violated) {
          return {
            codeValueDisplay: conv.display,
            mismatchDetail: `${key} evaluates to ${conv.display}, violating Confluence ${bound} ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ${contract.canonicalUnit}).`,
            suggestedFix: `Set ${key} ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} ${contract.canonicalUnit}).`,
          };
        }
      }
    }
  }

  // Check setTimeout(..., expr) for TIMEOUT_MS contracts
  if (contract.unitGroup === 'time') {
    const toMatch = line.match(SET_TIMEOUT_RE);
    if (toMatch) {
      const evalTo = evaluateStaticConstant(toMatch[1], env);
      if (evalTo) {
        const unit = evalTo.explicitUnit || 'ms';
        const conv = convertToCanonicalUnit(evalTo.value, unit, 'time');
        const isMin = contract.comparator === 'MIN';
        const op = isMin ? '>=' : '<=';
        const violated = isMin
          ? conv.canonicalValue < contract.thresholdCanonical
          : conv.canonicalValue > contract.thresholdCanonical;
        if (violated) {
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

  // Check body parser `{ limit: '2mb' }` for PAYLOAD_BYTES contracts
  if (contract.unitGroup === 'size') {
    const limMatch = line.match(LIMIT_OPTION_RE);
    if (limMatch) {
      const evalLim = evaluateStaticConstant(limMatch[1], env);
      if (evalLim) {
        const unit = inferIdentifierUnit('limit', 'size', evalLim, entry.file, line);
        const conv = convertToCanonicalUnit(evalLim.value, unit, 'size');
        const isMin = contract.comparator === 'MIN';
        const op = isMin ? '>=' : '<=';
        const violated = isMin
          ? conv.canonicalValue < contract.thresholdCanonical
          : conv.canonicalValue > contract.thresholdCanonical;
        if (violated) {
          const clampVerb = isMin ? 'Raise' : 'Clamp';
          const breachVerb = isMin ? 'falling below Confluence floor' : 'exceeding Confluence limit';
          return {
            codeValueDisplay: conv.display,
            mismatchDetail: `Body parser limit evaluates to ${conv.display}, ${breachVerb} ${contract.thresholdRaw}.`,
            suggestedFix: `${clampVerb} parser limit to ${op} ${contract.thresholdRaw} (${contract.thresholdCanonical} bytes).`,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Verifies a code snippet or unified git diff against Confluence spec contracts,
 * active Jira spec drift findings, and upstream blocker dependencies.
 */
export function verifyPatchAgainstSpec({
  issueContext,
  confluenceSpecs = [],
  blockerGraph = { unresolvedBlockers: [], stalledBlockers: [], cyclesDetected: [] },
  codeSnippetOrDiff = '',
  nowMs = Date.now(),
}) {
  const addedLines = parsePatchAddedLines(codeSnippetOrDiff);
  if (addedLines.length === 0) {
    throw new Error('codeSnippetOrDiff must contain at least one added or non-empty line.');
  }

  const report = analyzeSpecDrift({ issueContext, confluenceSpecs, blockerGraph, nowMs });
  const compiledContracts = compileSpecContracts(confluenceSpecs);
  const codeViolations = [];
  const violatedContractIds = new Set();

  for (const contract of compiledContracts) {
    if (contract.ruleType === 'NO_MUTATION') {
      for (const entry of addedLines) {
        const trimmed = entry.text.trim();
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;

        const routeMatch = entry.text.match(WRITE_ROUTE_CALL_RE);
        const methodMatch = entry.text.match(METHOD_ASSIGN_RE);
        const writeMethod = routeMatch
          ? routeMatch[1].toUpperCase()
          : (methodMatch && WRITE_METHOD_NAMES.has(methodMatch[1].toLowerCase()) ? methodMatch[1].toUpperCase() : null);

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
          break;
        }
      }
      continue;
    }

    if (contract.ruleType === 'NUMERIC_CEILING' || contract.ruleType === 'NUMERIC_FLOOR') {
      const evalEnv = Object.create(null);
      const op = contract.comparator === 'MIN' ? '>=' : '<=';
      const kindLabel = contract.domainKind === 'TIMEOUT_MS' ? 'Timeout' : 'Payload';
      const breachNoun = contract.comparator === 'MIN'
        ? 'Floor Breach'
        : (contract.domainKind === 'TIMEOUT_MS' ? 'Budget Breach' : 'Ceiling Breach');
      for (const entry of addedLines) {
        const hit = checkNumericLineAgainstContract(entry, contract, evalEnv);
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
          break;
        }
      }
      continue;
    }

    if (contract.ruleType === 'REQUIRED_CRYPTO_VERIFY') {
      // Check per-file so ordering (JSON parse vs HMAC check) is evaluated accurately
      const linesByFile = new Map();
      for (const entry of addedLines) {
        if (!linesByFile.has(entry.file)) linesByFile.set(entry.file, []);
        linesByFile.get(entry.file).push(entry);
      }

      for (const [fileName, fileEntries] of linesByFile.entries()) {
        const activeEntries = fileEntries.filter((e) => {
          const t = e.text.trim();
          return t && !t.startsWith('//') && !t.startsWith('#') && !t.startsWith('*');
        });
        const bypassEntry = activeEntries.find((e) => AUTH_BYPASS_RE.test(e.text));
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
          break;
        }

        const touchesHandlerOrJson = activeEntries.some((e) => WEBHOOK_HANDLER_CODE_RE.test(e.text));
        if (!touchesHandlerOrJson) continue;

        const parseEntry = activeEntries.find((e) => JSON_PARSE_CALL_RE.test(e.text));
        const verifyEntry = activeEntries.find((e) => CRYPTO_CODE_PRESENT_RE.test(e.text));

        if (!verifyEntry) {
          const targetEntry = parseEntry || activeEntries.find((e) => WEBHOOK_HANDLER_CODE_RE.test(e.text)) || activeEntries[0];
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
          break;
        }

        if (contract.requireBeforeParse && parseEntry && verifyEntry && parseEntry.line < verifyEntry.line) {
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
            diffLine: parseEntry.line,
            codeLine: normalizeSpace(parseEntry.text).slice(0, 180),
            mismatchDetail: `JSON parsing occurs at line ${parseEntry.line} before signature check at line ${verifyEntry.line}.`,
            suggestedFix: `Move ${normalizeSpace(verifyEntry.text).slice(0, 64)} above line ${parseEntry.line}.`,
          });
          break;
        }
      }
      continue;
    }

    if (contract.ruleType === 'PROHIBITION_PATTERN' && contract.patternKind === 'NO_SECRET_LOG') {
      for (const entry of addedLines) {
        if (CONSOLE_SECRET_RE.test(entry.text)) {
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
          break;
        }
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
  const codeComplianceScore = compiledContracts.length === 0 ? 0 : Math.max(0, 100 - penalty);

  let shipVerdict = 'APPROVE_TO_SHIP';
  if (codeViolations.some((v) => v.severity === 'CRITICAL' || v.severity === 'HIGH') || (codeViolations.length > 0 && codeComplianceScore < 80)) {
    shipVerdict = 'BLOCK_DO_NOT_SHIP';
  } else if (codeViolations.length > 0 || compiledContracts.length === 0) {
    shipVerdict = 'WARN_REVIEW_DRIFT';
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
  const ticketReadinessWarning = (shipVerdict === 'APPROVE_TO_SHIP' && (hasUnresolvedBlockers || report.driftScore > 0))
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
    analyzedAtUtc: new Date(nowMs).toISOString(),
    readOnly: true,
  };
}
