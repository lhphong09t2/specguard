/**
 * Read-only Atlassian Cloud Jira & Confluence REST client strictly scoped via `api.asUser()`.
 * Enforces input validation, bounded queries, per-invocation caching, and injectable SDK transport for offline testing.
 */

import defaultForgeApi, { route as defaultRoute } from '@forge/api';
import {
  extractConfluencePageIdsFromUrls,
  normalizeSpace,
  parseAdfDocument,
  parsePlainText,
  parseStorageXhtml,
  sanitizeSearchPhrase,
  tokenizeConcept,
} from './parsers.js';

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,8}$/;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
const PAGE_ID_RE = /^\d{3,20}$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function validateIssueKey(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (!ISSUE_KEY_RE.test(clean)) {
    throw new Error(`Invalid Jira issue key "${String(raw || '').slice(0, 32)}". Expected format like SEC-1.`);
  }
  return clean;
}

export function validateProjectKey(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (!PROJECT_KEY_RE.test(clean)) {
    throw new Error(`Invalid Jira project key "${String(raw || '').slice(0, 32)}". Expected format like CORE.`);
  }
  return clean;
}

export function validatePageId(raw) {
  const clean = String(raw || '').trim();
  if (!PAGE_ID_RE.test(clean)) {
    throw new Error(`Invalid Confluence page ID "${String(raw || '').slice(0, 32)}".`);
  }
  return clean;
}

export function resolveConfluencePageId(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (PAGE_ID_RE.test(trimmed)) return trimmed;
  const extracted = extractConfluencePageIdsFromUrls([trimmed]);
  if (extracted.length > 0 && PAGE_ID_RE.test(extracted[0])) {
    return extracted[0];
  }
  return validatePageId(trimmed);
}

export async function mapLimit(items, concurrency, fn, deadlineMs = Infinity) {
  const arr = Array.isArray(items) ? items : [];
  if (arr.length === 0) return { results: [], partial: false };
  const cap = Math.max(1, Math.min(8, concurrency || 4));
  const results = new Array(arr.length);
  let nextIdx = 0;
  let partial = false;

  async function worker() {
    while (true) {
      if (Date.now() > deadlineMs) {
        partial = true;
        break;
      }
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= arr.length) break;
      results[idx] = await fn(arr[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(cap, arr.length) }, () => worker());
  await Promise.all(workers);
  return { results: results.filter((r) => r !== undefined), partial };
}

function normalizeConfluenceWebUi(webui, pageId) {
  const raw = String(webui || '').trim();
  if (!raw) return `/wiki/pages/${pageId}`;
  if (raw === '/wiki' || raw.startsWith('/wiki/')) return raw;
  return `/wiki${raw.startsWith('/') ? '' : '/'}${raw}`;
}

export function createAtlassianClient(deps = {}) {
  const forgeApi = deps.forgeApi || defaultForgeApi;
  const route = deps.route || defaultRoute;

  async function requestWithRetry(requesterFn, label, routePath) {
    let attempt = 0;
    while (attempt <= 1) {
      const res = await requesterFn(routePath, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        try {
          return await res.json();
        } catch (parseErr) {
          const err = new Error(`${label} invalid JSON response: ${parseErr?.message || 'parse failed'}`);
          err.status = res.status;
          throw err;
        }
      }
      if (res.status === 429 && attempt === 0) {
        attempt += 1;
        const retryHeader = res.headers?.get ? res.headers.get('retry-after') : null;
        const retrySec = Number(retryHeader);
        const delayMs = Number.isFinite(retrySec) && retrySec > 0 ? Math.min(2000, retrySec * 1000) : 350;
        await sleep(delayMs);
        continue;
      }
      const body = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      const err = new Error(`${label} API HTTP ${res.status}: ${body.slice(0, 160)}`);
      err.status = res.status;
      throw err;
    }
    throw new Error(`${label} API rate limit exceeded after retry`);
  }

  async function jiraGet(routePath) {
    return requestWithRetry((p, opts) => forgeApi.asUser().requestJira(p, opts), 'Jira', routePath);
  }

  async function confluenceGet(routePath) {
    return requestWithRetry((p, opts) => forgeApi.asUser().requestConfluence(p, opts), 'Confluence', routePath);
  }

  function normalizeIssueObject(rawIssue, remoteLinks = []) {
    const fields = rawIssue?.fields || {};
    const parsedDesc = parseAdfDocument(fields.description);

    const rawComments = Array.isArray(fields.comment?.comments) ? fields.comment.comments.slice(-8) : [];
    const totalComments = Number.isFinite(fields.comment?.total) ? fields.comment.total : rawComments.length;
    const comments = [];
    const allUrls = [...parsedDesc.links];

    for (const rl of remoteLinks || []) {
      if (rl?.object?.url) allUrls.push(String(rl.object.url));
      if (rl?.globalId) allUrls.push(String(rl.globalId));
    }

    for (const c of rawComments) {
      const parsedBody = parseAdfDocument(c.body);
      allUrls.push(...parsedBody.links);
      comments.push({
        id: String(c.id || ''),
        author: c.author?.displayName || 'Team Member',
        updatedAt: c.updated || c.created || null,
        text: parsedBody.text,
        clauses: parsedBody.clauses,
      });
    }

    return {
      raw: rawIssue,
      key: String(rawIssue.key),
      summary: normalizeSpace(fields.summary),
      descriptionText: parsedDesc.text,
      clauses: parsedDesc.clauses,
      status: String(fields.status?.name || 'Unknown'),
      statusCategory: String(fields.status?.statusCategory?.key || 'unknown'),
      priority: String(fields.priority?.name || 'Medium'),
      issueType: String(fields.issuetype?.name || 'Task'),
      projectKey: String(fields.project?.key || rawIssue.key.split('-')[0]),
      assignee: fields.assignee?.displayName || 'Unassigned',
      updatedAt: fields.updated || null,
      createdAt: fields.created || null,
      comments,
      totalComments,
      commentsTruncated: totalComments > rawComments.length,
      linkedConfluencePageIds: extractConfluencePageIdsFromUrls(allUrls),
      remoteLinks: (remoteLinks || []).map((rl) => ({
        title: rl?.object?.title || 'Remote Link',
        url: rl?.object?.url || '',
      })).filter((rl) => rl.url),
    };
  }

  /**
   * Creates an isolated per-invocation client with memoized Jira/Confluence reads so single requests
   * never trigger duplicate HTTP calls AND never leak data across `asUser()` invocations.
   */
  function withInvocationScope() {
    const issueRawCache = new Map();
    const remoteLinkCache = new Map();
    const confluenceCache = new Map();

    async function fetchIssueRaw(issueKey) {
      const key = validateIssueKey(issueKey);
      if (!issueRawCache.has(key)) {
        const p = jiraGet(
          route`/rest/api/3/issue/${key}?fields=summary,description,status,priority,assignee,updated,created,issuetype,project,issuelinks,subtasks,parent,comment`
        ).catch((err) => {
          issueRawCache.delete(key);
          throw err;
        });
        issueRawCache.set(key, p);
      }
      return issueRawCache.get(key);
    }

    async function fetchRemoteLinks(key) {
      if (!remoteLinkCache.has(key)) {
        const p = jiraGet(route`/rest/api/3/issue/${key}/remotelink`).catch(() => []);
        remoteLinkCache.set(key, p);
      }
      return remoteLinkCache.get(key);
    }

    async function fetchIssueContext(issueKey) {
      const key = validateIssueKey(issueKey);
      const [rawIssue, remoteLinks] = await Promise.all([
        fetchIssueRaw(key),
        fetchRemoteLinks(key),
      ]);
      if (rawIssue?.key && !issueRawCache.has(rawIssue.key)) {
        issueRawCache.set(rawIssue.key, Promise.resolve(rawIssue));
      }
      return normalizeIssueObject(rawIssue, remoteLinks);
    }

    async function fetchConfluencePage(pageId, discoveryMode = 'LINKED') {
      const cleanId = validatePageId(pageId);
      if (!confluenceCache.has(cleanId)) {
        const p = (async () => {
          try {
            const page = await confluenceGet(route`/wiki/api/v2/pages/${cleanId}?body-format=atlas_doc_format`);
            const adfVal = page?.body?.atlas_doc_format?.value;
            let parsed = { text: '', clauses: [], links: [] };
            if (adfVal) {
              const adfObj = typeof adfVal === 'string' ? JSON.parse(adfVal) : adfVal;
              parsed = parseAdfDocument(adfObj);
            }
            if (!parsed.text) {
              const storagePage = await confluenceGet(route`/wiki/api/v2/pages/${cleanId}?body-format=storage`);
              parsed = parseStorageXhtml(storagePage?.body?.storage?.value || '');
            }
            return {
              id: String(page.id || cleanId),
              title: normalizeSpace(page.title || `Confluence #${cleanId}`),
              url: normalizeConfluenceWebUi(page?._links?.webui, cleanId),
              spaceId: page.spaceId ? String(page.spaceId) : null,
              versionNumber: page.version?.number ?? null,
              updatedAt: page.version?.createdAt || page.createdAt || null,
              text: parsed.text,
              clauses: parsed.clauses,
              links: parsed.links,
            };
          } catch (err) {
            const allowFallback = !err?.status || err.status === 404 || err.status === 410 || err.status === 501 || err instanceof SyntaxError;
            if (!allowFallback) throw err;
            const v1 = await confluenceGet(route`/wiki/rest/api/content/${cleanId}?expand=body.storage,version,space`);
            const parsed = parseStorageXhtml(v1?.body?.storage?.value || '');
            return {
              id: String(v1.id || cleanId),
              title: normalizeSpace(v1.title || `Confluence #${cleanId}`),
              url: normalizeConfluenceWebUi(v1?._links?.webui, cleanId),
              spaceKey: v1.space?.key || null,
              versionNumber: v1.version?.number ?? null,
              updatedAt: v1.version?.when || null,
              text: parsed.text,
              clauses: parsed.clauses,
              links: parsed.links,
            };
          }
        })().catch((err) => {
          confluenceCache.delete(cleanId);
          throw err;
        });
        confluenceCache.set(cleanId, p);
      }
      const base = await confluenceCache.get(cleanId);
      return { ...base, discoveryMode };
    }

    async function discoverSpecsForIssue(issueContext, explicitPageId) {
      if (explicitPageId) {
        const cleanExplicit = resolveConfluencePageId(explicitPageId);
        const page = await fetchConfluencePage(cleanExplicit, 'EXPLICIT');
        return [page];
      }

      const inaccessible = [];
      const linkedIds = (issueContext.linkedConfluencePageIds || []).slice(0, 3);
      if (linkedIds.length > 0) {
        const fetched = await Promise.all(
          linkedIds.map(async (pid) => {
            try {
              return await fetchConfluencePage(pid, 'LINKED');
            } catch (err) {
              inaccessible.push({ id: pid, status: err?.status || 403 });
              return null;
            }
          })
        );
        issueContext.inaccessibleSpecs = inaccessible;
        const pages = fetched.filter(Boolean);
        if (pages.length > 0 || inaccessible.length > 0) return pages;
      }

      const phrase = sanitizeSearchPhrase(issueContext.summary, 4);
      if (!phrase) return [];
      try {
        const cql = `type = page AND text ~ "${phrase.replace(/"/g, '')}"`;
        const res = await confluenceGet(route`/wiki/rest/api/content/search?cql=${cql}&limit=2&expand=version,space`);
        const results = Array.isArray(res?.results) ? res.results : [];
        const candidates = results.filter((r) => r?.id && PAGE_ID_RE.test(String(r.id)));
        const fetched = await Promise.all(
          candidates.map(async (r) => {
            try {
              return await fetchConfluencePage(String(r.id), 'CQL_FALLBACK');
            } catch {
              return null;
            }
          })
        );
        return fetched.filter(Boolean);
      } catch {
        return [];
      }
    }

    async function searchProjectIssues(projectKey, maxIssues = 8) {
      const cleanProject = validateProjectKey(projectKey);
      const parsedMax = Number(maxIssues);
      const limit = Math.min(15, Math.max(1, maxIssues !== undefined && maxIssues !== null && Number.isFinite(parsedMax) ? Math.trunc(parsedMax) : 8));
      const jql = `project = "${cleanProject}" AND statusCategory != Done ORDER BY updated DESC`;
      const fields = 'summary,description,status,priority,assignee,updated,created,issuetype,project,issuelinks,subtasks,comment';

      let payload;
      try {
        payload = await jiraGet(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${limit}&fields=${fields}`);
      } catch (err) {
        if (err.status === 404 || err.status === 410) {
          payload = await jiraGet(route`/rest/api/3/search?jql=${jql}&maxResults=${limit}&fields=${fields}`);
        } else {
          throw err;
        }
      }

      const rawIssues = Array.isArray(payload?.issues) ? payload.issues : [];
      for (const raw of rawIssues) {
        if (raw?.key) issueRawCache.set(raw.key, Promise.resolve(raw));
      }

      const { results } = await mapLimit(rawIssues, 5, async (rawIssue) => {
        const rl = await fetchRemoteLinks(rawIssue.key);
        return normalizeIssueObject(rawIssue, rl);
      });
      return results;
    }

    async function findJiraIssuesReferencingPage(pageId) {
      const cleanId = resolveConfluencePageId(pageId);
      const page = await fetchConfluencePage(cleanId, 'EXPLICIT');
      const titleWords = sanitizeSearchPhrase(page.title, 3);
      const jql = titleWords
        ? `(text ~ "${cleanId}" OR text ~ "${titleWords}") ORDER BY updated DESC`
        : `text ~ "${cleanId}" ORDER BY updated DESC`;
      const fields = 'summary,description,status,priority,assignee,updated,created,issuetype,project,issuelinks,subtasks,comment';
      const scanCap = 15;

      let candidateIssues = [];
      let totalCandidates = 0;
      try {
        const searchRes = await jiraGet(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${scanCap}&fields=${fields}`);
        candidateIssues = Array.isArray(searchRes?.issues) ? searchRes.issues : [];
        totalCandidates = Number.isFinite(searchRes?.total) ? searchRes.total : candidateIssues.length;
      } catch (err) {
        if (err.status === 404 || err.status === 410) {
          const fallback = await jiraGet(route`/rest/api/3/search?jql=${jql}&maxResults=${scanCap}&fields=${fields}`).catch(() => ({ issues: [] }));
          candidateIssues = Array.isArray(fallback?.issues) ? fallback.issues : [];
          totalCandidates = Number.isFinite(fallback?.total) ? fallback.total : candidateIssues.length;
        }
      }

      // Bounded 90d fallback JQL (Jira Cloud rejects unbounded `ORDER BY updated DESC` with HTTP 400)
      if (candidateIssues.length === 0) {
        const boundedJql = 'updated >= -90d ORDER BY updated DESC';
        try {
          const recent = await jiraGet(route`/rest/api/3/search/jql?jql=${boundedJql}&maxResults=${scanCap}&fields=${fields}`);
          candidateIssues = Array.isArray(recent?.issues) ? recent.issues : [];
          totalCandidates = Number.isFinite(recent?.total) ? recent.total : candidateIssues.length;
        } catch (err) {
          if (err.status === 404 || err.status === 410) {
            const legacy = await jiraGet(route`/rest/api/3/search?jql=${boundedJql}&maxResults=${scanCap}&fields=${fields}`).catch(() => ({ issues: [] }));
            candidateIssues = Array.isArray(legacy?.issues) ? legacy.issues : [];
          }
        }
      }

      for (const raw of candidateIssues) {
        if (raw?.key) issueRawCache.set(raw.key, Promise.resolve(raw));
      }

      const titleTokens = tokenizeConcept(page.title);
      const { results: scanned } = await mapLimit(candidateIssues.slice(0, scanCap), 5, async (rawIssue) => {
        const rl = await fetchRemoteLinks(rawIssue.key);
        const ctx = normalizeIssueObject(rawIssue, rl);
        const isLinked = ctx.linkedConfluencePageIds.includes(cleanId);
        const summaryTokens = tokenizeConcept(ctx.summary);
        const titleOverlap = titleTokens.filter((t) => summaryTokens.includes(t)).length >= 2;
        if (isLinked || titleOverlap) {
          return { issueContext: ctx, linkMode: isLinked ? 'LINKED' : 'CQL_FALLBACK' };
        }
        return null;
      });

      const matched = scanned.filter(Boolean);
      return {
        page,
        matchedIssues: matched,
        totalCandidates,
        truncated: totalCandidates > scanCap,
      };
    }

    return {
      fetchIssueRaw,
      fetchIssueContext,
      fetchConfluencePage,
      discoverSpecsForIssue,
      searchProjectIssues,
      findJiraIssuesReferencingPage,
      parsePlainText,
    };
  }

  // Expose top-level delegates that instantiate a fresh isolated scope per direct method call (so mocks/singleton callers remain stateless across calls)
  return {
    withInvocationScope,
    fetchIssueRaw: (issueKey) => withInvocationScope().fetchIssueRaw(issueKey),
    fetchIssueContext: (issueKey) => withInvocationScope().fetchIssueContext(issueKey),
    fetchConfluencePage: (pageId, discoveryMode) => withInvocationScope().fetchConfluencePage(pageId, discoveryMode),
    discoverSpecsForIssue: (issueContext, explicitPageId) => withInvocationScope().discoverSpecsForIssue(issueContext, explicitPageId),
    searchProjectIssues: (projectKey, maxIssues) => withInvocationScope().searchProjectIssues(projectKey, maxIssues),
    findJiraIssuesReferencingPage: (pageId) => withInvocationScope().findJiraIssuesReferencingPage(pageId),
    parsePlainText,
  };
}
