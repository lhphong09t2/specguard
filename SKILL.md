---
name: specguard-mcp
description: Read-only Confluence Spec-to-Code Contract Compiler, Pre-Ship Patch Gate, Spec-to-Issue Drift, Comment Scope Creep, and Blocker Dependency Chain Guard across Jira and Confluence.
---

# SpecGuard Agent Skill & Atlassian MCP Usage Guide

Connect any MCP-compatible assistant (Claude Code, Cursor, VS Code, Codex, or Atlassian Rovo Chat) to **SpecGuard MCP** via its Atlassian-hosted Forge MCP endpoint (`https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada`, with **`Expose tools to MCP-compatible apps`** enabled in Atlassian Admin) alongside Atlassian Remote MCP (`https://mcp.atlassian.com/v2/mcp`) to verify Jira issues AND validate unified git diffs against live Confluence specifications before merging code or shipping sprints.

## Strict Safety Invariants
- All **5** tools run **100% read-only (`GET`)** inside Atlassian Forge (`Runs on Atlassian`, zero external API egress, zero persistent PII storage).
- Always respect `api.asUser()` user permissions; never fabricate issue keys, Confluence page IDs, line numbers, or quotes.

## Mandatory 2-Step Agent Workflow (`compare-spec-drift` -> `verify-patch-against-spec`)
1. Run `compare-spec-drift` (`issueKey`) first to detect Jira vs. Confluence drift and active upstream blockers.
2. Run `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`) before finalizing any diff or PR review.
3. Mark the delivery **ship-safe** ONLY when `shipVerdict === "APPROVE_TO_SHIP"` AND `hasUnresolvedBlockers === false` AND `ticketReadinessWarning === null`.

## Exposed MCP Tools (`rovo:mcp`)

1. `compare-spec-drift` (`issueKey`, optional `confluencePageId`)
   - Parses Jira ADF descriptions + comments + linked/discovered Confluence specifications (`atlas_doc_format` or Storage XHTML).
   - Detects `POLARITY_CONTRADICTION`, `NUMERIC_THRESHOLD_MISMATCH`, `MISSING_REQUIREMENT`, `COMMENT_SCOPE_CREEP`, `STALE_SPEC_LAG`, and `UNRESOLVED_BLOCKERS`.
2. `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`, optional `confluencePageId`)
   - Compiles Confluence clauses into executable invariants (`NO_MUTATION`, `NUMERIC_CEILING` / `NUMERIC_FLOOR` with safe static constant evaluation, `REQUIRED_CRYPTO_VERIFY` including pre-parse ordering, `PROHIBITION_PATTERN`) and returns `shipVerdict`, `codeComplianceScore`, `hasUnresolvedBlockers`, `ticketReadinessWarning`, `compiledContracts`, and `codeViolations` (`diffFile:diffLine`).
3. `trace-blocker-chain` (`issueKey`, optional `maxDepth` `1..3`)
   - Bounded, cycle-safe traversal of `issuelinks` and incomplete subtasks returning `rootBlockers`, `stalledBlockers`, `cyclesDetected`, and `downstreamBlocked`.
4. `inspect-issue-context` (`issueKey`)
   - Returns clean normalized Markdown summary/description, remote Confluence links, and recent comments.
5. `audit-sprint-readiness` (`projectKey`, optional `maxIssues` `1..15`)
   - Ranks active open Jira issues by `driftScore` (`0..100`) and unresolved blocker count (`READY` / `REVIEW_DRIFT` / `BLOCKED`).
