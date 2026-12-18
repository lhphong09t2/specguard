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

const SAMPLE_FAILING_DIFF = [
  'diff --git a/src/routes/status.js b/src/routes/status.js',
  '--- a/src/routes/status.js',
  '+++ b/src/routes/status.js',
  '@@ -10,4 +10,10 @@',
  '+const WEBHOOK_RETRY_TIMEOUT_MS = 30 * 1000;',
  "+const MAX_PAYLOAD_LIMIT = '2mb';",
  "+router.post('/webhook/status', async (req, res) => {",
  '+  const body = JSON.parse(req.rawBody);',
  "+  return res.json({ status: 'ok', retryTimeout: WEBHOOK_RETRY_TIMEOUT_MS, bytes: body?.length });",
  '+});',
].join('\n');

const SAMPLE_COMPLIANT_DIFF = [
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
  "+  return res.json({ status: 'ok', retryTimeout: WEBHOOK_RETRY_TIMEOUT_MS, maxBytes: MAX_PAYLOAD_BYTES, id: body?.id });",
  '+});',
].join('\n');

function renderCompiledContractsStrip(contracts = []) {
  const sec = el('section', 'sg-section sg-contracts-sec');
  const hdr = el('div', 'sg-contracts-hdr');
  hdr.append(
    el('h3', 'sg-section-title', 'Compiled Executable Spec Guardrails'),
    el('span', 'sg-pill sg-pill--neutral', `${contracts.length} executable rule(s)`)
  );
  sec.append(hdr);

  if (!contracts.length) {
    sec.append(el('p', 'sg-muted', 'No executable Confluence contracts compiled for this issue yet.'));
    return sec;
  }

  const grid = el('div', 'sg-contracts-grid');
  for (const c of contracts) {
    const chip = el('div', `sg-contract-pill sg-contract-pill--${String(c.severity || 'MEDIUM').toLowerCase()}`);
    const top = el('div', 'sg-contract-top');
    top.append(
      el('span', 'sg-sev-tag', c.severity),
      el('span', 'sg-contract-type', c.ruleType)
    );
    chip.append(top, el('div', 'sg-contract-summary', c.summary));
    grid.append(chip);
  }
  sec.append(grid);
  return sec;
}

function renderPatchResult(container, res) {
  if (!res || !res.ok) {
    const errBox = el('div', 'sg-verdict-banner sg-verdict-banner--block');
    errBox.append(
      el('div', 'sg-verdict-title', 'PATCH CHECK ERROR'),
      el('div', 'sg-verdict-sub', res?.error || 'Unable to verify patch against specification.')
    );
    container.replaceChildren(errBox);
    return;
  }

  const v = res.verification;
  const out = el('div', 'sg-patch-results');
  const mod = v.shipVerdict === 'APPROVE_TO_SHIP'
    ? 'approve'
    : (v.shipVerdict === 'WARN_REVIEW_DRIFT' ? 'warn' : 'block');

  const banner = el('div', `sg-verdict-banner sg-verdict-banner--${mod}`);
  banner.append(
    el('div', 'sg-verdict-title', `${v.shipVerdict} · ${v.codeComplianceScore}/100 compliance`),
    el(
      'div',
      'sg-verdict-sub',
      `${v.compiledContracts.length} compiled contracts · ${v.passedContracts.length} passed · ${v.codeViolations.length} code breach(es) · ${v.analyzedLinesCount} diff line(s) scanned`
    )
  );
  out.append(banner);

  if (v.codeViolations.length === 0 && (v.unresolvedBlockers.length > 0 || v.specDriftScore > 0)) {
    const note = el(
      'div',
      'sg-ticket-note',
      `Code patch complies with all ${v.compiledContracts.length} compiled Confluence rule(s). Note: Jira issue ${v.issueKey} still has ${v.unresolvedBlockers.length} unresolved blocker(s) and ${v.specDriftScore}/100 ticket drift in Tab 1.`
    );
    out.append(note);
  }

  if (v.codeViolations.length > 0) {
    const vTitle = el('h3', 'sg-section-title', `Executable Code Breaches (${v.codeViolations.length})`);
    out.append(vTitle);
    for (const viol of v.codeViolations) {
      const card = el('article', 'sg-card sg-card--violation');
      const cardTop = el('div', 'sg-card-top');
      cardTop.append(
        el('span', `sg-sev-badge sg-sev-badge--${String(viol.severity || 'HIGH').toLowerCase()}`, viol.severity),
        el('span', 'sg-rule-pill', viol.ruleType),
        el('span', 'sg-loc-pill', `${viol.diffFile}:${viol.diffLine}`)
      );
      const codePre = el('pre', 'sg-code-line', viol.codeLine);
      const detail = el('p', 'sg-viol-detail', viol.mismatchDetail);
      const specRef = el('div', 'sg-viol-spec', `Spec (${viol.specTitle} · ${viol.specSection}): "${viol.specQuote}"`);
      const fix = el('div', 'sg-viol-fix', `Suggested Fix: ${viol.suggestedFix}`);
      card.append(cardTop, el('h4', 'sg-card-title', viol.title), codePre, detail, specRef, fix);
      out.append(card);
    }
  }

  if (v.passedContracts.length > 0) {
    const passSec = el('div', 'sg-pass-box');
    passSec.append(el('h3', 'sg-section-title', `Passed Spec Contracts (${v.passedContracts.length})`));
    const ul = el('ul', 'sg-pass-list');
    for (const p of v.passedContracts) {
      const li = el('li', 'sg-pass-item');
      li.append(
        el('span', 'sg-pass-check', 'PASS'),
        el('span', 'sg-pass-text', `${p.ruleType}: ${p.summary}`)
      );
      ul.append(li);
    }
    passSec.append(ul);
    out.append(passSec);
  }

  container.replaceChildren(out);
}

function renderPatchGateSection(report, pageInput) {
  const pane = el('div', 'sg-tab-pane sg-hidden');
  pane.setAttribute('data-pane', 'patch');

  const intro = el(
    'p',
    'sg-muted',
    `Paste a unified git diff or code snippet to verify ${report.issueKey} against live compiled Confluence contracts (100% read-only static gate).`
  );

  const actions = el('div', 'sg-patch-actions');
  const failBtn = el('button', 'sg-btn', 'Load Failing Sample Diff');
  failBtn.type = 'button';
  const fixBtn = el('button', 'sg-btn', 'Load Compliant Fixed Diff');
  fixBtn.type = 'button';
  const runBtn = el('button', 'sg-btn sg-btn-primary', 'Run Pre-Ship Gate');
  runBtn.type = 'button';
  actions.append(failBtn, fixBtn, runBtn);

  const diffArea = document.createElement('textarea');
  diffArea.className = 'sg-input sg-code-input';
  diffArea.rows = 6;
  diffArea.spellcheck = false;
  diffArea.placeholder = 'Paste unified git diff or code snippet here...';
  diffArea.value = SAMPLE_FAILING_DIFF;

  const resultBox = el('div', 'sg-patch-result-box');

  failBtn.addEventListener('click', () => {
    diffArea.value = SAMPLE_FAILING_DIFF;
  });
  fixBtn.addEventListener('click', () => {
    diffArea.value = SAMPLE_COMPLIANT_DIFF;
  });
  runBtn.addEventListener('click', async () => {
    runBtn.disabled = true;
    const orig = runBtn.textContent;
    runBtn.textContent = 'Verifying Patch...';
    try {
      const res = await invoke('verifyPatch', {
        issueKey: report.issueKey,
        confluencePageId: pageInput?.value?.trim() || undefined,
        codeSnippetOrDiff: diffArea.value,
      });
      renderPatchResult(resultBox, res);
    } catch (err) {
      renderPatchResult(resultBox, { ok: false, error: err?.message || 'Patch verification failed.' });
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = orig;
    }
  });

  pane.append(intro, actions, diffArea, resultBox);
  return pane;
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

  const contracts = Array.isArray(data.compiledContracts) ? data.compiledContracts : [];
  const tabs = el('div', 'sg-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabDriftBtn = el('button', 'sg-tab sg-tab--active', 'Spec Drift & Blockers');
  tabDriftBtn.type = 'button';
  tabDriftBtn.setAttribute('role', 'tab');
  tabDriftBtn.setAttribute('aria-selected', 'true');
  tabDriftBtn.setAttribute('data-tab', 'drift');

  const tabPatchBtn = el('button', 'sg-tab', `Pre-Ship Patch Gate (${contracts.length} rules)`);
  tabPatchBtn.type = 'button';
  tabPatchBtn.setAttribute('role', 'tab');
  tabPatchBtn.setAttribute('aria-selected', 'false');
  tabPatchBtn.setAttribute('data-tab', 'patch');

  tabs.append(tabDriftBtn, tabPatchBtn);
  wrap.append(tabs);

  const driftPane = el('div', 'sg-tab-pane');
  driftPane.setAttribute('data-pane', 'drift');
  const patchPane = renderPatchGateSection(report, pageInput);

  function activateTab(mode) {
    const isDrift = mode === 'drift';
    tabDriftBtn.classList.toggle('sg-tab--active', isDrift);
    tabDriftBtn.setAttribute('aria-selected', String(isDrift));
    tabPatchBtn.classList.toggle('sg-tab--active', !isDrift);
    tabPatchBtn.setAttribute('aria-selected', String(!isDrift));
    driftPane.classList.toggle('sg-hidden', !isDrift);
    patchPane.classList.toggle('sg-hidden', isDrift);
  }
  tabDriftBtn.addEventListener('click', () => activateTab('drift'));
  tabPatchBtn.addEventListener('click', () => activateTab('patch'));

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
  driftPane.append(
    renderCompiledContractsStrip(contracts),
    specsSec,
    renderFindingsSection(report),
    renderBlockersSection(data.blockerGraph)
  );
  wrap.append(driftPane, patchPane);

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
      `v${page.versionNumber ?? '?'} • ${page.clauseCount} parsed clauses • ${data.compiledContractCount ?? page.compiledContractCount ?? 0} executable contracts • ${data.matchedCount} linked Jira issue(s)`,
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
