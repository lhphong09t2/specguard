---
name: specguard-mcp
description: Read-only Confluence Spec-to-Code Contract Compiler, Pre-Ship Patch Gate, Spec-to-Issue Drift, Comment Scope Creep, and Blocker Dependency Chain Guard across Jira and Confluence.
---

# SpecGuard Agent Skill & Atlassian MCP Guide

Connect any MCP-compatible AI coding assistant (Claude Code, Cursor, VS Code, Codex, or Atlassian Rovo Chat) to **SpecGuard MCP** via its Atlassian-hosted Forge MCP endpoint (`https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada`) alongside Atlassian Remote MCP (`https://mcp.atlassian.com/v2/mcp`). Enable **`Expose tools to MCP-compatible apps`** for SpecGuard in Atlassian Admin (`Apps -> Connected apps / Atlassian MCP server`) before connecting external clients.

## Quick Setup (External MCP Clients)

```bash
claude mcp add --transport http specguard https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada
claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp
claude mcp list
```

Cursor / VS Code `.mcp.json`:

```json
{
  "mcpServers": {
    "specguard": {
      "url": "https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada"
    },
    "atlassian": {
      "url": "https://mcp.atlassian.com/v2/mcp"
    }
  }
}
```

## Strict Safety Invariants
- All **5** tools run **100% read-only (`GET`)** inside Atlassian Forge (`Runs on Atlassian`, zero external API egress, zero persistent customer PII storage).
- Enforces `api.asUser()` Jira & Confluence user permissions; never fabricates issue keys, Confluence page IDs, line numbers, or spec quotes.

## Mandatory 2-Step Gate Workflow (`compare-spec-drift` -> `verify-patch-against-spec`)
1. Run `compare-spec-drift` (`issueKey`, optional `confluencePageId`) FIRST before changing code to surface missing guardrails, contradictory comments, and unresolved upstream blockers.
2. Run `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`, optional `confluencePageId`) BEFORE approving any diff, commit, or PR.
3. Verdict handling:
   - `BLOCK_DO_NOT_SHIP`: Reject ship/merge and remediate every cited `diffFile:diffLine` violation.
   - `WARN_REVIEW_DRIFT`: Zero compiled spec rules or minor non-blocking drift; confirm whether a Confluence spec needs to be linked before shipping.
   - `APPROVE_TO_SHIP`: Declare **fully ship-safe** ONLY when `hasUnresolvedBlockers === false` AND `ticketReadinessWarning === null`. Otherwise, explicitly report open Jira blockers/spec drift alongside patch compliance.

## Exposed Read-Only MCP Tools (`rovo:mcp`)

1. `compare-spec-drift` (`issueKey`, optional `confluencePageId`)
   - Detects `POLARITY_CONTRADICTION`, `NUMERIC_THRESHOLD_MISMATCH`, `MISSING_REQUIREMENT`, `COMMENT_SCOPE_CREEP`, `STALE_SPEC_LAG`, `SPEC_ACCESS_DENIED`, and `UNRESOLVED_BLOCKERS`.
2. `verify-patch-against-spec` (`issueKey`, `codeSnippetOrDiff`, optional `confluencePageId`)
   - Compiles Confluence clauses into executable invariants (`NO_MUTATION`, `NUMERIC_CEILING`/`NUMERIC_FLOOR` for latency/payload/retry/request counts with safe static constant evaluation, `REQUIRED_CRYPTO_VERIFY` with pre-parse call ordering, `NO_SECRET_LOG`, `UNSAFE_SINK`, `TRANSPORT_HTTPS`, `NO_WILDCARD_CORS`) returning `shipVerdict`, `codeComplianceScore`, `hasUnresolvedBlockers`, `ticketReadinessWarning`, `compiledContracts`, `passedContracts`, and `codeViolations` (`diffFile:diffLine`).
3. `trace-blocker-chain` (`issueKey`, optional `maxDepth` `1..3`)
   - Cycle-safe graph traversal over Jira `issuelinks` (`blocks`, `is blocked by`, `depends on`, `requires`) and incomplete subtasks returning `rootBlockers`, `stalledBlockers`, `cyclesDetected`, and `downstreamBlocked`.
4. `inspect-issue-context` (`issueKey`)
   - Normalized ADF summary/description, remote Confluence links, and recent comments.
5. `audit-sprint-readiness` (`projectKey`, optional `maxIssues` `1..15`)
   - Bounded concurrent ranking of open Jira issues by `driftScore` (`0..100`) and unresolved blockers (`READY` / `REVIEW_DRIFT` / `BLOCKED`).
