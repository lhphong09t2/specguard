/**
 * Read-only Atlassian Cloud Jira & Confluence REST client strictly scoped via `api.asUser()`.
 * Enforces input validation, bounded queries, and injectable SDK transport for offline testing.
 */

import defaultForgeApi, { route as defaultRoute } from '@forge/api';
import {
  extractConfluencePageIdsFromUrls,
  normalizeSpace,
  parseAdfDocument,
  parsePlainText,
  parseStorageXhtml,
  tokenizeConcept,
} from './parsers.js';

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,8}$/;
const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
const PAGE_ID_RE = /^\d{3,20}$/;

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

function sanitizeSearchPhrase(text, maxTerms = 4) {
  const tokens = tokenizeConcept(text).filter((t) => t.length >= 3);
  return tokens.slice(0, maxTerms).join(' ');
}

export function createAtlassianClient(deps = {}) {
  const forgeApi = deps.forgeApi || defaultForgeApi;
  const route = deps.route || defaultRoute;

  async function jiraGet(routePath) {
    const res = await forgeApi.asUser().requestJira(routePath, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Jira API HTTP ${res.status}: ${body.slice(0, 160)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function confluenceGet(routePath) {
    const res = await forgeApi.asUser().requestConfluence(routePath, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Confluence API HTTP ${res.status}: ${body.slice(0, 160)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function normalizeIssueObject(rawIssue, remoteLinks = []) {
    const fields = rawIssue?.fields || {};
    const parsedDesc = parseAdfDocument(fields.description);

    const rawComments = Array.isArray(fields.comment?.comments) ? fields.comment.comments.slice(-8) : [];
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
      linkedConfluencePageIds: extractConfluencePageIdsFromUrls(allUrls),
      remoteLinks: (remoteLinks || []).map((rl) => ({
        title: rl?.object?.title || 'Remote Link',
        url: rl?.object?.url || '',
      })).filter((rl) => rl.url),
    };
  }

  async function fetchIssueRaw(issueKey) {
    const key = validateIssueKey(issueKey);
    return jiraGet(
      route`/rest/api/3/issue/${key}?fields=summary,description,status,priority,assignee,updated,created,issuetype,project,issuelinks,subtasks,parent,comment`
    );
  }

  async function fetchIssueContext(issueKey) {
    const key = validateIssueKey(issueKey);
    const [rawIssue, remoteLinks] = await Promise.all([
      fetchIssueRaw(key),
      jiraGet(route`/rest/api/3/issue/${key}/remotelink`).catch(() => []),
    ]);
    return normalizeIssueObject(rawIssue, remoteLinks);
  }

  async function fetchConfluencePage(pageId, discoveryMode = 'LINKED') {
    const cleanId = validatePageId(pageId);
    // Try v2 with atlas_doc_format first, then storage format fallback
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
      const webUi = page?._links?.webui ? `/wiki${page._links.webui.startsWith('/') ? '' : '/'}${page._links.webui}` : `/wiki/pages/${cleanId}`;
      return {
        id: String(page.id || cleanId),
        title: normalizeSpace(page.title || `Confluence #${cleanId}`),
        url: webUi,
        spaceId: page.spaceId ? String(page.spaceId) : null,
        versionNumber: page.version?.number ?? null,
        updatedAt: page.version?.createdAt || page.createdAt || null,
        text: parsed.text,
        clauses: parsed.clauses,
        links: parsed.links,
        discoveryMode,
      };
    } catch {
      const v1 = await confluenceGet(route`/wiki/rest/api/content/${cleanId}?expand=body.storage,version,space`);
      const parsed = parseStorageXhtml(v1?.body?.storage?.value || '');
      const webUi = v1?._links?.webui ? `/wiki${v1._links.webui.startsWith('/') ? '' : '/'}${v1._links.webui}` : `/wiki/pages/${cleanId}`;
      return {
        id: String(v1.id || cleanId),
        title: normalizeSpace(v1.title || `Confluence #${cleanId}`),
        url: webUi,
        spaceKey: v1.space?.key || null,
        versionNumber: v1.version?.number ?? null,
        updatedAt: v1.version?.when || null,
        text: parsed.text,
        clauses: parsed.clauses,
        links: parsed.links,
        discoveryMode,
      };
    }
  }

  async function discoverSpecsForIssue(issueContext, explicitPageId) {
    if (explicitPageId) {
      const page = await fetchConfluencePage(explicitPageId, 'EXPLICIT');
      return [page];
    }

    const linkedIds = (issueContext.linkedConfluencePageIds || []).slice(0, 3);
    if (linkedIds.length > 0) {
      const pages = [];
      for (const pid of linkedIds) {
        try {
          pages.push(await fetchConfluencePage(pid, 'LINKED'));
        } catch {
          // Skip inaccessible pages gracefully
        }
      }
      if (pages.length > 0) return pages;
    }

    // Read-only bounded CQL fallback using top summary keywords
    const phrase = sanitizeSearchPhrase(issueContext.summary, 4);
    if (!phrase) return [];
    try {
      const cql = `type = page AND text ~ "${phrase.replace(/"/g, '')}"`;
      const res = await confluenceGet(route`/wiki/rest/api/content/search?cql=${cql}&limit=2&expand=version,space`);
      const results = Array.isArray(res?.results) ? res.results : [];
      const specs = [];
      for (const r of results) {
        if (r?.id && PAGE_ID_RE.test(String(r.id))) {
          try {
            specs.push(await fetchConfluencePage(String(r.id), 'CQL_FALLBACK'));
          } catch {
            // Skip page if permissions restrict read
          }
        }
      }
      return specs;
    } catch {
      return [];
    }
  }

  async function searchProjectIssues(projectKey, maxIssues = 8) {
    const cleanProject = validateProjectKey(projectKey);
    const limit = Math.min(15, Math.max(1, Number.parseInt(maxIssues, 10) || 8));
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
    const results = [];
    for (const rawIssue of rawIssues) {
      const rl = await jiraGet(route`/rest/api/3/issue/${rawIssue.key}/remotelink`).catch(() => []);
      results.push(normalizeIssueObject(rawIssue, rl));
    }
    return results;
  }

  async function findJiraIssuesReferencingPage(pageId) {
    const cleanId = validatePageId(pageId);
    const page = await fetchConfluencePage(cleanId, 'EXPLICIT');
    const titleWords = sanitizeSearchPhrase(page.title, 3);
    const jql = titleWords
      ? `(text ~ "${cleanId}" OR text ~ "${titleWords}") ORDER BY updated DESC`
      : `text ~ "${cleanId}" ORDER BY updated DESC`;
    const fields = 'summary,description,status,priority,assignee,updated,issuetype,project,issuelinks,subtasks,comment';

    let candidateIssues = [];
    try {
      const searchRes = await jiraGet(route`/rest/api/3/search/jql?jql=${jql}&maxResults=8&fields=${fields}`);
      candidateIssues = Array.isArray(searchRes?.issues) ? searchRes.issues : [];
    } catch {
      const fallback = await jiraGet(route`/rest/api/3/search?jql=${jql}&maxResults=8&fields=${fields}`).catch(() => ({ issues: [] }));
      candidateIssues = Array.isArray(fallback?.issues) ? fallback.issues : [];
    }

    // If JQL yielded nothing (remote links are not always text-indexed), scan top recent Jira issues as bounded fallback
    if (candidateIssues.length === 0) {
      const recent = await jiraGet(route`/rest/api/3/search/jql?jql=${'ORDER BY updated DESC'}&maxResults=8&fields=${fields}`).catch(() => ({ issues: [] }));
      candidateIssues = Array.isArray(recent?.issues) ? recent.issues : [];
    }

    const matched = [];
    for (const rawIssue of candidateIssues.slice(0, 8)) {
      const rl = await jiraGet(route`/rest/api/3/issue/${rawIssue.key}/remotelink`).catch(() => []);
      const ctx = normalizeIssueObject(rawIssue, rl);
      const isLinked = ctx.linkedConfluencePageIds.includes(cleanId);
      const titleOverlap = tokenizeConcept(page.title).filter((t) => tokenizeConcept(ctx.summary).includes(t)).length >= 2;
      if (isLinked || titleOverlap) {
        matched.push({ issueContext: ctx, linkMode: isLinked ? 'LINKED' : 'CQL_FALLBACK' });
      }
    }

    return { page, matchedIssues: matched };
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
