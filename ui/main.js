import { invoke, router, view } from '@forge/bridge';

const rootEl = document.getElementById('app');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearAndAppend(parent, child) {
  parent.replaceChildren(child);
}

async function copyText(text, statusTarget, label) {
  try {
    await navigator.clipboard.writeText(text);
    if (statusTarget) statusTarget.textContent = `Copied ${label}`;
  } catch {
    if (statusTarget) statusTarget.textContent = `Clipboard blocked — copy manually from output`;
  }
}

function renderBanner(titleText, subtitleText, status, score) {
  const banner = el('div', `sg-banner is-${status}`);
  const main = el('div', 'sg-banner-main');
  const title = el('div', 'sg-banner-title');
  title.append(el('span', null, titleText));
  title.append(el('span', 'sg-pill is-ro', 'Read-Only asUser'));
  main.append(title);
  main.append(el('div', 'sg-banner-sub', subtitleText));

  const scoreBox = el('div', 'sg-score-box');
  scoreBox.append(el('span', 'sg-score-num', `${score}`));
  scoreBox.append(el('span', null, '/100 drift'));

  banner.append(main, scoreBox);
  return banner;
}

function renderBlockersSection(blockerGraph) {
  const sec = el('section', 'sg-section');
  const head = el('div', 'sg-section-head');
  head.append(el('h2', 'sg-section-title', 'Upstream & Downstream Blocker Chain'));
  const unresolvedCount = (blockerGraph?.unresolvedBlockers || []).length;
  head.append(
    el(
      'span',
      `sg-pill ${unresolvedCount > 0 ? 'sev-CRITICAL' : 'status-READY'}`,
      unresolvedCount > 0 ? `${unresolvedCount} Active Blocker(s)` : '0 Active Blockers'
    )
  );
  sec.append(head);

  if (!blockerGraph || ((blockerGraph.upstreamNodes || []).length === 0 && (blockerGraph.downstreamBlocked || []).length === 0)) {
    sec.append(el('p', 'sg-detail', 'No Jira blocking links or incomplete subtasks found.'));
    return sec;
  }

  const list = el('div', 'sg-list');
  for (const node of blockerGraph.upstreamNodes || []) {
    const card = el('div', 'sg-card');
    const cHead = el('div', 'sg-card-head');
    const btn = el('button', 'sg-link-btn', `${node.key} — ${node.summary}`);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      router.open(`/browse/${encodeURIComponent(node.key)}`).catch(() => {});
    });
    const pill = el(
      'span',
      `sg-pill ${node.statusCategory === 'done' ? 'status-READY' : (node.stalled ? 'sev-CRITICAL' : 'sev-HIGH')}`,
      `${node.status}${node.stalled ? ` • STALLED ${node.stalledDays}d` : ''} • depth ${node.depth}`
    );
    cHead.append(btn, pill);
    card.append(cHead);
    card.append(el('div', 'sg-meta', `Assignee: ${node.assignee} • Priority: ${node.priority}`));
    list.append(card);
  }

  for (const down of blockerGraph.downstreamBlocked || []) {
    const card = el('div', 'sg-card');
    const cHead = el('div', 'sg-card-head');
    cHead.append(el('span', 'sg-card-title', `Downstream waiting on this issue: ${down.key} — ${down.summary}`));
    cHead.append(el('span', 'sg-pill is-info', down.status));
    card.append(cHead);
    list.append(card);
  }

  sec.append(list);
  return sec;
}

function renderFindingsSection(report) {
  const sec = el('section', 'sg-section');
  const head = el('div', 'sg-section-head');
  head.append(el('h2', 'sg-section-title', `Spec vs Issue Evidence (${report.findings.length})`));
  sec.append(head);

  if (!report.findings || report.findings.length === 0) {
    sec.append(el('p', 'sg-detail', 'Jira issue requirements, comments, and linked Confluence specification are aligned cleanly.'));
    return sec;
  }

  const list = el('div', 'sg-list');
  for (const f of report.findings) {
    const card = el('div', 'sg-card');
    const cHead = el('div', 'sg-card-head');
    cHead.append(el('span', 'sg-card-title', f.title));
    cHead.append(el('span', `sg-pill sev-${f.severity}`, f.severity));
    card.append(cHead);
    card.append(el('p', 'sg-detail', f.detail));

    if (f.specQuote || f.issueQuote) {
      const quotes = el('div', 'sg-quotes');
      if (f.specQuote) {
        const qSpec = el('div', 'sg-quote-box');
        qSpec.append(el('div', 'sg-quote-label', 'Confluence Specification'));
        qSpec.append(el('div', null, f.specQuote));
        quotes.append(qSpec);
      }
      if (f.issueQuote) {
        const qIssue = el('div', 'sg-quote-box');
        qIssue.append(el('div', 'sg-quote-label', 'Jira Issue / Comment'));
        qIssue.append(el('div', null, f.issueQuote));
        quotes.append(qIssue);
      }
      card.append(quotes);
    }

    if (f.citation) {
      card.append(el('div', 'sg-meta', `Source: ${f.citation}`));
    }
    list.append(card);
  }
  sec.append(list);
  return sec;
}

function renderJiraView(data, contextIssueKey, onReload) {
  const wrap = el('div', 'sg-list');
  const report = data.report;

  const statusMsg =
    report.readinessStatus === 'BLOCKED'
      ? `${report.findingCounts.critical} critical / blocker issue(s) must be resolved before shipping`
      : report.readinessStatus === 'REVIEW_DRIFT'
        ? `${report.findingCounts.total} specification or scope drift signal(s) detected`
        : 'Specification, issue comments, and blocker dependencies look healthy';

  wrap.append(
    renderBanner(
      `${report.issueKey}: ${report.readinessStatus}`,
      statusMsg,
      report.readinessStatus,
      report.driftScore
    )
  );

  // Controls toolbar
  const toolbar = el('div', 'sg-toolbar');
  const pageInput = el('input', 'sg-input');
  pageInput.type = 'text';
  pageInput.placeholder = 'Optional Confluence Page ID (override auto-discovery)';
  if (report.specsAnalyzed?.[0]?.id) {
    pageInput.value = report.specsAnalyzed[0].id;
  }

  const scanBtn = el('button', 'sg-btn sg-btn-primary', 'Re-scan');
  scanBtn.type = 'button';
  scanBtn.addEventListener('click', () => {
    const pid = pageInput.value.trim();
    onReload(pid || null);
  });

  const copyPromptBtn = el('button', 'sg-btn', 'Copy Rovo Prompt');
  copyPromptBtn.type = 'button';
  const copyStatus = el('span', 'sg-toast', '');
  copyPromptBtn.addEventListener('click', () => {
    const pidPart = pageInput.value.trim() ? ` against Confluence page ${pageInput.value.trim()}` : '';
    copyText(
      `@SpecGuard Check ${contextIssueKey}${pidPart} for spec drift, comment scope creep, and blocker chains.`,
      copyStatus,
      'Rovo Prompt'
    );
  });

  const copyMcpBtn = el('button', 'sg-btn', 'Copy MCP Call');
  copyMcpBtn.type = 'button';
  copyMcpBtn.addEventListener('click', () => {
    const args = pageInput.value.trim()
      ? { issueKey: contextIssueKey, confluencePageId: pageInput.value.trim() }
      : { issueKey: contextIssueKey };
    copyText(JSON.stringify({ tool: 'compare-spec-drift', arguments: args }), copyStatus, 'MCP Call');
  });

  toolbar.append(pageInput, scanBtn, copyPromptBtn, copyMcpBtn, copyStatus);
  wrap.append(toolbar);

  // Analyzed Confluence specs section
  const specsSec = el('section', 'sg-section');
  const specsHead = el('div', 'sg-section-head');
  specsHead.append(el('h2', 'sg-section-title', `Confluence Specs Checked (${report.specsAnalyzed.length})`));
  specsSec.append(specsHead);
  if (report.specsAnalyzed.length === 0) {
    specsSec.append(el('p', 'sg-detail', 'No Confluence page linked yet. Paste a Confluence Page ID above to verify against a specific spec.'));
  } else {
    for (const s of report.specsAnalyzed) {
      const row = el('div', 'sg-card-head');
      const link = el('button', 'sg-link-btn', `${s.title} (#${s.id}, v${s.versionNumber ?? '?'})`);
      link.type = 'button';
      link.addEventListener('click', () => {
        if (s.url) router.open(s.url).catch(() => {});
      });
      row.append(link);
      row.append(el('span', 'sg-pill is-info', s.discoveryMode));
      specsSec.append(row);
    }
  }
  wrap.append(specsSec);
  wrap.append(renderFindingsSection(report));
  wrap.append(renderBlockersSection(data.blockerGraph));

  return wrap;
}

function renderConfluenceView(data) {
  const wrap = el('div', 'sg-list');
  const page = data.page;
  const maxDrift = (data.issueComparisons || []).reduce((acc, it) => Math.max(acc, it.driftScore || 0), 0);
  const overallStatus = (data.issueComparisons || []).some((i) => i.readinessStatus === 'BLOCKED')
    ? 'BLOCKED'
    : (data.issueComparisons || []).some((i) => i.readinessStatus === 'REVIEW_DRIFT')
      ? 'REVIEW_DRIFT'
      : 'READY';

  wrap.append(
    renderBanner(
      `SpecGuard: ${page.title}`,
      `v${page.versionNumber ?? '?'} • ${page.clauseCount} parsed clauses • ${data.matchedCount} linked Jira issue(s)`,
      overallStatus,
      maxDrift
    )
  );

  const sec = el('section', 'sg-section');
  sec.append(el('h2', 'sg-section-title', 'Jira Tickets Implementing This Spec'));
  if (!data.issueComparisons || data.issueComparisons.length === 0) {
    sec.append(el('p', 'sg-detail', 'No Jira issues referencing this Confluence page were found yet.'));
  } else {
    const list = el('div', 'sg-list');
    for (const item of data.issueComparisons) {
      const card = el('div', 'sg-card');
      const head = el('div', 'sg-card-head');
      const btn = el('button', 'sg-link-btn', `${item.issueKey} — ${item.issueSummary}`);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        router.open(`/browse/${encodeURIComponent(item.issueKey)}`).catch(() => {});
      });
      head.append(btn);
      head.append(el('span', `sg-pill status-${item.readinessStatus}`, `${item.readinessStatus} • ${item.driftScore}/100`));
      card.append(head);
      if (item.findings?.[0]) {
        card.append(el('p', 'sg-detail', `Top finding: [${item.findings[0].severity}] ${item.findings[0].title}`));
      } else {
        card.append(el('p', 'sg-detail', 'Aligned with specification requirements and no unresolved blockers.'));
      }
      list.append(card);
    }
    sec.append(list);
  }
  wrap.append(sec);
  return wrap;
}

async function boot() {
  try {
    await view.theme.enable().catch(() => {});
    const ctx = await view.getContext();
    const issueKey = ctx?.extension?.issue?.key || null;
    const contentId = ctx?.extension?.content?.id || null;

    if (issueKey) {
      const loadIssue = async (overridePageId = null) => {
        const res = await invoke('analyzeIssue', {
          issueKey,
          ...(overridePageId ? { confluencePageId: overridePageId } : {}),
        });
        if (!res?.ok) throw new Error(res?.error || 'Issue analysis failed.');
        clearAndAppend(rootEl, renderJiraView(res, issueKey, loadIssue));
      };
      await loadIssue(null);
      return;
    }

    if (contentId) {
      const res = await invoke('analyzeConfluenceSpec', { pageId: contentId });
      if (!res?.ok) throw new Error(res?.error || 'Confluence spec analysis failed.');
      clearAndAppend(rootEl, renderConfluenceView(res));
      return;
    }

    throw new Error('Unable to detect Jira issue key or Confluence page context.');
  } catch (err) {
    const errBox = el('div', 'sg-error');
    errBox.append(el('strong', null, 'SpecGuard Read-Only Check Error: '));
    errBox.append(el('span', null, err?.message || 'Unexpected error.'));
    clearAndAppend(rootEl, errBox);
  }
}

boot();
