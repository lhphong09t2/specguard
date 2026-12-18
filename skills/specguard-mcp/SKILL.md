---
name: specguard-mcp
description: Read-only Confluence Spec-to-Code Contract Compiler, Pre-Ship Patch Gate, Spec Drift, and Blocker Dependency Chain Guard across Jira and Confluence.
---

# SpecGuard MCP Skill (`rovo:skill` + Atlassian MCP Server)

Connect external coding agents (Claude Code, Cursor, VS Code, Codex, or Atlassian Rovo Chat) to **SpecGuard MCP** (`https://mcp.atlassian.com/v2/mcp`) to verify Jira tickets and code diffs against live Confluence engineering contracts before writing code or merging PRs.

## Safety & Execution Guarantees
- All **5** tools run **100% read-only (`GET`)** inside Atlassian Forge (`Runs on Atlassian`, zero external egress, zero persistent customer storage, `api.asUser()` user-permission enforcement).
- Never fabricate issue keys, Confluence page IDs, line numbers, or spec quotes.

## Mandatory 2-Step Agent Workflow (`compare-spec-drift` -> `verify-patch-against-spec`)
1. Always call `compare-spec-drift` (`issueKey`) FIRST before modifying code to surface missing Confluence guardrails, comment scope creep, and upstream blockers.
2. Always call `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`) BEFORE approving any diff or concluding an issue is safe to merge.
3. Declare a task **ship-safe** ONLY when ALL THREE hold:
   - `shipVerdict === "APPROVE_TO_SHIP"`
   - `hasUnresolvedBlockers === false`
   - `ticketReadinessWarning === null`
   If `ticketReadinessWarning` is non-null or `hasUnresolvedBlockers === true`, state explicitly that the code diff complies while the underlying Jira issue still has open blockers/spec drift.

## Exposed Read-Only MCP Tools (`rovo:mcp`)

1. `compare-spec-drift` (`issueKey`, optional `confluencePageId`)
   - Detects `POLARITY_CONTRADICTION`, `NUMERIC_THRESHOLD_MISMATCH`, `MISSING_REQUIREMENT`, `COMMENT_SCOPE_CREEP`, `STALE_SPEC_LAG`, and `UNRESOLVED_BLOCKERS`.
2. `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`, optional `confluencePageId`)
   - Dynamically compiles Confluence clauses into executable code invariants (`NO_MUTATION`, unit-normalized `NUMERIC_CEILING` / `NUMERIC_FLOOR`, `REQUIRED_CRYPTO_VERIFY`, `PROHIBITION_PATTERN`), evaluates static constant arithmetic safely without `eval`, and returns `shipVerdict`, `codeComplianceScore (0..100)`, `hasUnresolvedBlockers`, `ticketReadinessWarning`, `compiledContracts`, `passedContracts`, and `codeViolations` (`diffFile:diffLine`).
3. `trace-blocker-chain` (`issueKey`, optional `maxDepth` `1..3`)
   - Cycle-safe BFS over `issuelinks` and incomplete subtasks returning `rootBlockers`, `stalledBlockers`, `cyclesDetected`, and `downstreamBlocked`.
4. `inspect-issue-context` (`issueKey`)
   - Normalized Markdown Jira summary/description, remote Confluence links, and recent comments.
5. `audit-sprint-readiness` (`projectKey`, optional `maxIssues` `1..15`)
   - Ranks active open Jira issues by `driftScore` (`0..100`) and unresolved blockers (`READY` / `REVIEW_DRIFT` / `BLOCKED`).
