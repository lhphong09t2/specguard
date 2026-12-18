# SpecGuard v4 — Confluence Spec Compiler, Drift Guard & Pre-Ship MCP Patch Gate

**Codegeist 2026 Entry (`Apps for Software Teams` · `Best App with Atlassian MCP` · `Best Agents — Rovo`)**

SpecGuard is a **100% read-only, zero-external-egress Atlassian Forge application** that unifies a **Rovo Agent (`rovo:agent`)**, an **Atlassian MCP Server (`rovo:mcp` + `rovo:skill`)**, a **2-Tab Jira Issue Panel (`jira:issuePanel`)** featuring an interactive **Pre-Ship Patch Gate**, and a **Confluence Spec Byline (`confluence:contentBylineItem`)** so developers and AI coding agents catch requirement drift, hidden blocker chains, AND non-compliant code diffs before shipping.

---

## Architecture Flow (`100% Runs on Atlassian`)

```text
  +---------------------------+        +-----------------------------------+
  |  Atlassian Rovo Chat      |        |  External MCP Coding Agents       |
  |  (@SpecGuard Agent)       |        |  (Claude Code, Cursor, VS Code)   |
  +-------------+-------------+        +-----------------+-----------------+
                |                                        |  Atlassian Remote MCP + SKILL.md
                +-------------------+--------------------+  (https://mcp.atlassian.com/v2/mcp)
                                    v
                +----------------------------------------+
                | Atlassian Forge Cloud (nodejs22.x)     |
                | - rovo:mcp (SpecGuard MCP — 5 GET tools)
                | - rovo:skill (skills/specguard-mcp)    |
                | - jira:issuePanel (2 Tabs + Patch Gate)|
                | - confluence:contentBylineItem         |
                +-------------------+--------------------+
                                    |  api.asUser() Read-Only GET
          +-------------------------+-------------------------+
          v                                                   v
  +-----------------------------+               +-----------------------------+
  | Jira Cloud REST v3          |               | Confluence Cloud REST v2/v1 |
  | Issue ADF + Remote Links +  |               | Page ADF / Storage XHTML +  |
  | Comments + Blocker Graph    |               | Spec-to-Code Compiler       |
  +--------------+--------------+               +--------------+--------------+
                 +----------------------+----------------------+
                                        v
             +----------------------------------------------------+
             | Deterministic Drift, Blocker & Patch Gate Engine   |
             | - Unit-normalized numeric checks (5s == 5000ms)    |
             | - Safe static constant expr evaluator (0 eval)     |
             | - Polarity contradictions & comment scope creep    |
             | - NO_MUTATION, NUMERIC_CEILING, CRYPTO_VERIFY gate |
             | - Cycle-safe BFS blocker graph (root + stalled)    |
             +----------------------------------------------------+
```

---

## What's New in SpecGuard v4.0.0 (`Best App with Atlassian MCP`)

1. **Dynamic Confluence Spec-to-Code Contract Compiler (`src/core/codeGuard.js`):** Automatically compiles Confluence rules (`read-only endpoints`, `<= 5s` latency ceilings, `<= 256 KB` payload limits, `HMAC-SHA256 before JSON.parse`) into inspectable executable contracts.
2. **Pre-Ship Patch Gate (`verify-patch-against-spec` MCP Tool + Jira Tab 2):** Coding assistants via MCP or engineers directly inside Jira paste a unified `git diff` or code snippet and get deterministic `BLOCK_DO_NOT_SHIP` / `APPROVE_TO_SHIP` verdicts with safe recursive-descent constant arithmetic evaluation (`30 * 1000 == 30000ms`), `diffFile:diffLine` pinpointing, and exact Confluence citations.
3. **Closed-Loop Ticket + Code Protection:** Prevents broken overrides hiding in Jira comments or code PRs from ever passing code review silently.

---

## Connect Any Coding Agent via Atlassian MCP

Register SpecGuard's Atlassian-hosted Forge `rovo:mcp` server (`https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada`) alongside Atlassian's Remote MCP server (`https://mcp.atlassian.com/v2/mcp`) after enabling **`Expose tools to MCP-compatible apps`** for SpecGuard in Atlassian Admin:

```bash
claude mcp add --transport http specguard https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada
claude mcp add --transport http atlassian https://mcp.atlassian.com/v2/mcp
claude mcp list
```

Cursor / VS Code `.mcp.json` configuration:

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

Once connected, enable **SpecGuard** in `Atlassian Admin -> Apps -> Connected apps / Atlassian MCP server`, then follow the mandatory 2-step workflow (`compare-spec-drift` -> `verify-patch-against-spec`):
> *"Use SpecGuard MCP `compare-spec-drift` and `verify-patch-against-spec` for `<ISSUE_KEY>` before we merge this webhook handler diff."*

Sample deterministic JSON output from `verify-patch-against-spec`:

```json
{
  "ok": true,
  "issueKey": "SEC-9",
  "shipVerdict": "BLOCK_DO_NOT_SHIP",
  "codeComplianceScore": 40,
  "hasUnresolvedBlockers": true,
  "ticketReadinessWarning": null,
  "codeViolations": [
    {
      "ruleType": "NUMERIC_CEILING",
      "diffFile": "src/routes/status.js",
      "diffLine": 10,
      "mismatchDetail": "WEBHOOK_RETRY_TIMEOUT_MS evaluates to 30s (30000 ms), violating Confluence ceiling <= 5s (5000 ms)."
    }
  ]
}
```

---

## Judge 60-Second Verification Fixture

Install SpecGuard onto any Jira + Confluence test site using the Forge Sharing link on our Devpost submission (or deploy your own clone via Forge CLI) and reproduce both **`BLOCKED · 86/100 drift`** AND **`BLOCK_DO_NOT_SHIP -> APPROVE_TO_SHIP`**:

1. **Create a Confluence Page** titled **`Payments Webhook Gateway v2 Spec`**:
   - `Webhook status endpoints MUST remain strictly read-only without POST write handlers.`
   - `Webhook retry timeout MUST NOT exceed 5s across downstream gateways.`
   - `Inbound payload limit MUST stay <= 256 KB.`
   - `Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.`
2. **Create Blocker Jira Task (`B`) & Feature Jira Story (`A`):**
   - Link Story `A` Web Link -> Confluence page, Work item `is blocked by` -> Task `B`.
   - Story `A` description: `Webhook status endpoints keep retry timeout <= 5000ms.` and `Inbound payload limit stays <= 256 KB.`
   - Add contradictory comment: `Update from sync: Let us bump webhook retry timeout to 30s and enable a POST write route on the status endpoint. Also add mandatory weekly CSV email digest export.`
3. **Verify All 4 Surfaces:**
   - **Jira Issue Panel Tab 1 (`Spec Drift & Blockers`):** Shows **`BLOCKED · 86/100 drift`**, **`4` compiled executable spec guardrails**, `CRITICAL` polarity contradiction, `HIGH` threshold mismatch, `MEDIUM` missing HMAC obligation, `MEDIUM` comment scope creep, and upstream blocker `B`.
   - **Jira Issue Panel Tab 2 (`Pre-Ship Patch Gate`):** Click **`Load Failing Sample Diff`** -> **`Run Pre-Ship Gate`** (`BLOCK_DO_NOT_SHIP · 0/100` with `diffFile:diffLine` breach cards); click **`Load Compliant Fixed Diff`** -> **`Run Pre-Ship Gate`** (`APPROVE_TO_SHIP · 100/100`, `4/4` contracts passed).
   - **Confluence Spec Page (`SpecGuard Check` byline):** Shows `4 parsed clauses`, `4 executable contracts`, linked Story `A`, and `BLOCKED · 86/100`.
   - **Atlassian Rovo Chat / Remote MCP (`verify-patch-against-spec`):** Ask `@SpecGuard` to audit an issue or verify a diff.

---

## Exposed Read-Only MCP Tools (`rovo:mcp`)

| Tool Key | Input | Output |
|---|---|---|
| `compare-spec-drift` | `issueKey`, optional `confluencePageId` | `readinessStatus`, `driftScore (0..100)`, verbatim Spec vs. Issue/Comment evidence cards |
| `verify-patch-against-spec` | `issueKey`, `codeSnippetOrDiff`, optional `confluencePageId` | `shipVerdict`, `codeComplianceScore (0..100)`, `hasUnresolvedBlockers`, `ticketReadinessWarning`, `compiledContracts`, `codeViolations` (`diffFile:diffLine`) |
| `trace-blocker-chain` | `issueKey`, optional `maxDepth (1..3)` | `unresolvedBlockers`, `rootBlockers`, `stalledBlockers`, `cyclesDetected`, `downstreamBlocked` |
| `inspect-issue-context` | `issueKey` | Normalized ADF Markdown summary/description, remote Confluence links, recent comments |
| `audit-sprint-readiness` | `projectKey`, optional `maxIssues (1..15)` | Ranked active issues by `driftScore` and unresolved blockers (`READY` / `REVIEW_DRIFT` / `BLOCKED`) |

---

## Security & Privacy Model

- **Zero External Egress:** `permissions.external` is empty; `uiMain` builds offline via `esbuild` with strict CSP checks (`0` inline scripts, `0` external URLs, `0` `eval`/`Function`).
- **Least-Privilege Read-Only Scopes:** Uses exclusively `api.asUser()` with `read:jira-work`, `read:jira-user`, `read:confluence-content.all`, `read:page:confluence`, `read:space:confluence`.
- **Zero Persistent Customer PII Storage:** Zero database/KVS writes; all checks run ephemerally per user request inside Atlassian Forge (`Runs on Atlassian` eligible).

---

## Local Build, Security Check & Test

```bash
npm install
npm run build
npm test
```

License: [MIT](./LICENSE)
