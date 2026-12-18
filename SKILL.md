---
name: specguard-mcp
description: Read-only Spec-to-Issue Drift, Comment Scope Creep, and Blocker Dependency Chain Guard across Jira and Confluence.
---

# SpecGuard Agent Skill & MCP Usage Guide

Connect any MCP-compatible assistant (Claude Desktop, Cursor, VS Code, Codex, or Atlassian Rovo Chat) to **SpecGuard MCP** to verify Jira issues against Confluence specifications before writing code or shipping sprints.

## Strict Safety Invariants
- All 4 tools run **100% read-only (`GET`)** inside Atlassian Forge (`Runs on Atlassian`, zero external API egress, zero persistent PII storage).
- Always respect `api.asUser()` user permissions; never fabricate issue keys, Confluence page IDs, or quotes.

## Exposed MCP Tools (`rovo:mcp`)

1. `compare-spec-drift` (`issueKey`, optional `confluencePageId`)
   - Parses Jira ADF descriptions + comments + linked/discovered Confluence specifications (`atlas_doc_format` or Storage XHTML).
   - Detects `POLARITY_CONTRADICTION`, `NUMERIC_THRESHOLD_MISMATCH`, `MISSING_REQUIREMENT`, `COMMENT_SCOPE_CREEP`, `STALE_SPEC_LAG`, and `UNRESOLVED_BLOCKERS`.
2. `trace-blocker-chain` (`issueKey`, optional `maxDepth` `1..3`)
   - Bounded, cycle-safe traversal of `issuelinks` and incomplete subtasks returning `rootBlockers`, `stalledBlockers`, `cyclesDetected`, and `downstreamBlocked`.
3. `inspect-issue-context` (`issueKey`)
   - Returns clean normalized Markdown summary/description, remote Confluence links, and recent comments.
4. `audit-sprint-readiness` (`projectKey`, optional `maxIssues` `1..15`)
   - Ranks active open Jira issues by `driftScore` (`0..100`) and unresolved blocker count (`READY` / `REVIEW_DRIFT` / `BLOCKED`).
