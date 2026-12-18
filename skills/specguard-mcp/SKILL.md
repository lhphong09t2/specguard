---
name: specguard-mcp
description: Read-only Spec-to-Issue Drift, Comment Scope Creep, and Blocker Dependency Chain Guard across Jira and Confluence.
---

# SpecGuard Skill (Read-Only Engineering Context Guard)

Use SpecGuard MCP tools whenever an engineer, team lead, Rovo agent, or external coding assistant (Claude, Cursor, VS Code, Codex) asks whether a Jira ticket or sprint aligns with its Confluence specification and blocker graph before coding, merging, or shipping.

## Strict Safety Invariants
- All SpecGuard tools are **100% read-only (`GET`)** executing under the authenticated user's Atlassian permissions (`api.asUser()`).
- Never claim to mutate Jira issues, transitions, comments, or Confluence pages.
- Always surface exact deterministic citations returned by SpecGuard: `issueKey`, `pageId`/`pageTitle`, `versionNumber`, conflicting clause quotes, numeric thresholds, `driftScore` (`0..100`), and `blockerChain`.

## Tool Selection Workflows

### 1. Check Spec-to-Issue Drift (`compare-spec-drift`)
Call `compare-spec-drift` when asked:
- *"Does this Jira issue match the Confluence spec?"*
- *"Check PROJ-12 for missing acceptance criteria, contradicting limits, or comment scope creep."*
- *"Why are comments on this ticket contradicting the design doc?"*

Pass `issueKey` (e.g. `CORE-12`) and optionally `confluencePageId` if explicitly known. Present findings grouped by severity (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`) with side-by-side Spec vs. Issue/Comment evidence quotes and `readinessStatus` (`READY`, `REVIEW_DRIFT`, `BLOCKED`).

### 2. Trace Blocker Dependency Chain (`trace-blocker-chain`)
Call `trace-blocker-chain` when asked:
- *"What blocks CORE-12 and where is the root bottleneck?"*
- *"Are there stale upstream blockers or cycles holding up this issue?"*

Pass `issueKey` and `maxDepth` (`1..3`, default `2`). Highlight `unresolvedBlockers`, `rootBlockers`, `stalledBlockers` (unchanged `>= 5` days or unassigned), and any `cyclesDetected`.

### 3. Inspect Full Issue Context (`inspect-issue-context`)
Call `inspect-issue-context` when full normalized issue text (ADF converted to clean Markdown), remote Confluence links, subtasks, and recent comments are needed directly.

### 4. Audit Project / Sprint Ship Readiness (`audit-sprint-readiness`)
Call `audit-sprint-readiness` when reviewing a whole project (`projectKey`, e.g. `CORE`, `maxIssues` up to `15`) to rank open work items by missing Confluence spec links, active unresolved blockers, and high drift risk before release.
