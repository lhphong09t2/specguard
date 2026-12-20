# SpecGuard v4.1.0 — Confluence Spec Compiler, Drift Guard & Pre-Ship MCP Patch Gate

**Codegeist 2026 Entry (`Apps for Software Teams` · Bonus Prize: `Best App with Atlassian MCP` · Built with `rovo:agent`, `rovo:mcp`, `rovo:skill`, `jira:issuePanel`, `confluence:contentBylineItem`)**

SpecGuard is a **100% read-only, zero-external-egress Atlassian Forge application** that unifies an **Atlassian MCP Server (`rovo:mcp` + `rovo:skill`)**, a **Rovo Agent (`rovo:agent`)**, an **Icon-First 2-Tab Jira Issue Panel (`jira:issuePanel`)** featuring an interactive **Pre-Ship Patch Gate**, and a **Confluence Spec Byline (`confluence:contentBylineItem`)** so developers and AI coding agents catch requirement drift, hidden blocker chains, AND non-compliant code diffs before shipping.

---

## Architecture Flow (`100% Runs on Atlassian`)

```text
  +---------------------------+        +-----------------------------------+
  |  Atlassian Rovo Chat      |        |  External MCP Coding Agents       |
  |  (@SpecGuard Agent)       |        |  (Claude Code, Cursor, VS Code)   |
  +-------------+-------------+        +-----------------+-----------------+
                |                                        |  Forge MCP + Remote MCP
                +-------------------+--------------------+  (https://mcp.atlassian.com/forge/...)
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
             | - Unit-normalized numeric bounds (5s == 5000ms)    |
             | - Safe static constant expr evaluator (0 eval)     |
             | - Polarity contradictions & comment scope creep    |
             | - NO_MUTATION, NUMERIC_CEILING/FLOOR, CRYPTO_VERIFY|
             | - NO_SECRET_LOG, UNSAFE_SINK, HTTPS, NO_CORS_*     |
             | - Cycle-safe BFS blocker graph (root + stalled)    |
             +----------------------------------------------------+
```

---

## What's New in SpecGuard v4.1.0 (Forge Production Major v4 / 4.1.0)

1. **Universal Confluence Spec-to-Code Contract Compiler (`src/core/codeGuard.js`):** Compiles Confluence clauses dynamically across 8 engineering contract families:
   - `NO_MUTATION` (read-only / GET-only routes across Express/Next.js/FastAPI/Flask/Go/Spring without false positives on comments, strings, or outbound `fetch`)
   - `NUMERIC_CEILING` & `NUMERIC_FLOOR` (`<= 5s` latency timeouts, `<= 256 KB` payload limits, and count limits such as retries/requests/concurrency with strict `<`/`>`/`<=`/`>=` semantics and zero `eval`)
   - `REQUIRED_CRYPTO_VERIFY` (verifying `createHmac` / `timingSafeEqual` / `verifyHmac*` strictly *before* `JSON.parse`, including same-line column order & per-handler segmentation)
   - `PROHIBITION_PATTERN` (`NO_SECRET_LOG`, `UNSAFE_SINK` for `eval`/`innerHTML`/shell/raw SQL, `TRANSPORT_HTTPS`, and `NO_WILDCARD_CORS`)
2. **Pre-Ship Patch Gate & Zero-Setup Onboarding (`verify-patch-against-spec` MCP Tool + Jira Tab 2):** Coding assistants via MCP or engineers in Jira paste any unified `git diff` or snippet and get `BLOCK_DO_NOT_SHIP` / `WARN_REVIEW_DRIFT` / `APPROVE_TO_SHIP` with `diffFile:diffLine` pinpointing. Fresh Jira issues without linked Confluence pages offer an interactive **Try sample spec** sandbox and URL-capable **`Spec source`** loader (accepts both numeric Page IDs and full Confluence URLs).
3. **Resilient Multi-Surface Execution:** Per-invocation scoped API memoization (`0` shared global state across users), bounded concurrent sprint/byline scans, bi-directional `Dependency` (`depends on`) link traversal, cycle detection across the bounded `maxDepth (1–3)` / `maxNodes (5–25)` subgraph, and explicit `SPEC_ACCESS_DENIED` reporting on restricted specs.

---

## Connect Any Coding Agent via Atlassian MCP

Register SpecGuard's Atlassian-hosted Forge `rovo:mcp` server (`https://mcp.atlassian.com/forge/0071504c-b673-4e07-8801-12b7afafaada`) alongside Atlassian's Remote MCP server (`https://mcp.atlassian.com/v2/mcp`) after enabling **`Expose tools to MCP-compatible apps`** for SpecGuard in Atlassian Admin (`Apps -> Connected apps / Atlassian MCP server`):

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

Once connected, follow the mandatory 2-step workflow (`compare-spec-drift` -> `verify-patch-against-spec`):
> *"Use SpecGuard MCP `compare-spec-drift` and `verify-patch-against-spec` for `<ISSUE_KEY>` before we merge this webhook handler diff."*

Sample deterministic JSON output from `verify-patch-against-spec` (1 `HIGH` breach: `100 - 25 = 75`):

```json
{
  "ok": true,
  "issueKey": "SEC-9",
  "shipVerdict": "BLOCK_DO_NOT_SHIP",
  "codeComplianceScore": 75,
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

Install SpecGuard onto any Jira + Confluence site using the Forge Sharing link on our Devpost submission (or try **Try sample spec** immediately on any unlinked Jira ticket):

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
   - **Jira Issue Panel Tab 1 (`Drift`):** Displays the alignment health gauge (`14/100 · Drift 86/100`, `Blocked · 2 critical issues (1 blocker)`), compiled Confluence rules, `CRITICAL` polarity contradiction, `HIGH` threshold mismatch, missing HMAC obligation, comment scope creep, and upstream blocker `B`. *(On unlinked tickets without an explicit Confluence link, clicking **Try sample spec** launches an interactive client-side rule sandbox labeled **`SAMPLE`**).*
   - **Jira Issue Panel Tab 2 (`Patch gate`):** Click **`Sample: Failing`** -> **`Check patch`** (`Don't ship — 4 rules broken` with `diffFile:diffLine` diff-gutter cards); click **`Fixed`** -> **`Check patch`** (`Patch passes all 4 rules`, `100` compliance score, plus explicit `ISSUE STILL BLOCKED` ticket-readiness caveat).
   - **Confluence Spec Page (`SpecGuard Check` byline):** Displays alignment score & rule severity bar, compiled executable contract rows, linked Story `A` (`Drift 86`), and a quick Rovo prompt copy button.
   - **Atlassian Rovo Chat (`@SpecGuard` Agent) & Remote MCP:** Ask `@SpecGuard` to audit an issue or verify a diff with exact read-only citations.

---

## Exposed Read-Only MCP Tools (`rovo:mcp`)

| Tool Key | Input | Output |
|---|---|---|
| `compare-spec-drift` | `issueKey`, optional `confluencePageId` | `readinessStatus`, `driftScore (0..100)`, verbatim Spec vs. Issue/Comment evidence cards |
| `verify-patch-against-spec` | `issueKey`, `codeSnippetOrDiff`, optional `confluencePageId` | `shipVerdict`, `codeComplianceScore (0..100)`, `hasUnresolvedBlockers`, `ticketReadinessWarning`, `compiledContracts`, `codeViolations` (`diffFile:diffLine`) |
| `trace-blocker-chain` | `issueKey`, optional `maxDepth (1..3)` | `unresolvedBlockers`, `rootBlockers`, `stalledBlockers`, `cyclesDetected`, `downstreamBlocked` |
| `inspect-issue-context` | `issueKey` | Normalized ADF summary/description, remote Confluence links, recent comments |
| `audit-sprint-readiness` | `projectKey`, optional `maxIssues (1..15)` | Ranked active open issues by `driftScore` and unresolved blockers (`READY` / `REVIEW_DRIFT` / `BLOCKED`) |

---

## Security & Privacy Model

- **Zero External Egress:** `permissions.external` is empty; `uiMain` builds offline via `esbuild` with strict CSP checks (`0` inline scripts, `0` unallowlisted external URLs, `0` `eval`/`Function`).
- **Least-Privilege Read-Only Scopes:** Uses exclusively `api.asUser()` with `read:jira-work`, `read:jira-user`, `read:confluence-content.all`, `read:page:confluence`, `read:space:confluence`, and `search:confluence`.
- **Zero Persistent Customer PII Storage:** Zero database/KVS writes; all checks run ephemerally per user request inside Atlassian Forge (`Runs on Atlassian` eligible).

---

## Local Build, Security Check & Test

```bash
npm install
npm run build
npm test
```

License: [MIT](./LICENSE)
