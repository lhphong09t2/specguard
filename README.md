# SpecGuard — Spec-to-Issue Drift & Blocker Context Guard

**Codegeist 2026 Entry (`Apps for Software Teams` · `Best Agents — Rovo` · `Best App with Atlassian MCP`)**

SpecGuard is a **100% read-only, zero-external-egress Atlassian Forge application** that unifies a **Rovo Agent (`rovo:agent`)**, an **Atlassian MCP Server (`rovo:mcp` + open-source `SKILL.md`)**, a **Jira Issue Panel (`jira:issuePanel`)**, and a **Confluence Spec Byline (`confluence:contentBylineItem`)** so engineering teams catch requirement drift and hidden upstream blocker chains before writing code or shipping a sprint.

---

## Architecture Flow (`100% Runs on Atlassian`)

```text
  +---------------------------+        +-----------------------------------+
  |  Atlassian Rovo Chat      |        |  External MCP Assistants          |
  |  (@SpecGuard Agent)       |        |  (Claude, Cursor, VS Code, Codex) |
  +-------------+-------------+        +-----------------+-----------------+
                |                                        |  MCP + SKILL.md
                +-------------------+--------------------+
                                    v
                +----------------------------------------+
                | Atlassian Forge Cloud (nodejs22.x)     |
                | - rovo:mcp (SpecGuard MCP)             |
                | - rovo:skill (specguard-mcp/SKILL.md)  |
                | - jira:issuePanel + confluence:byline  |
                +-------------------+--------------------+
                                    |  api.asUser() Read-Only GET
          +-------------------------+-------------------------+
          v                                                   v
  +-----------------------------+               +-----------------------------+
  | Jira Cloud REST v3          |               | Confluence Cloud REST v2/v1 |
  | Issue ADF + Remote Links +  |               | Page ADF / Storage XHTML +  |
  | Comments + Blocker Graph    |               | Keyword Spec Discovery      |
  +--------------+--------------+               +--------------+--------------+
                 +----------------------+----------------------+
                                        v
             +----------------------------------------------------+
             | Deterministic Drift & Blocker Engine               |
             | - Unit-normalized numeric checks (5s == 5000ms)    |
             | - Polarity contradictions (PROHIBITION vs MUTATE)  |
             | - Comment scope creep & missing requirements       |
             | - Cycle-safe BFS blocker graph (root + stalled)    |
             +----------------------------------------------------+
```

---

## Why SpecGuard?

1. **Specifications drift silently:** Confluence engineering docs specify strict `MUST` / `NEVER` rules, latency budgets (`<= 5s`), and payload ceilings (`<= 256 KB`), while Jira acceptance criteria miss security controls or late Jira comments propose conflicting overrides (`"bump timeout to 30s"` / `"add POST write route"`).
2. **Blockers hide upstream:** A ticket looks actionable until an unassigned or stalled upstream dependency `2–3` hops away freezes delivery.
3. **Deterministic, Verifiable Evidence:** SpecGuard never alters tickets (`0` write scopes), uses zero paid external LLM APIs, and surfaces verbatim side-by-side Spec vs. Issue/Comment quotes, normalized unit deltas, and exact Confluence/Jira citations.

---

## Judge 60-Second Verification Fixture

Install SpecGuard onto any Jira + Confluence test site using the public Forge Sharing link on our Devpost submission (or deploy your own clone via Forge CLI) and paste this exact `60`-second fixture to reproduce **`BLOCKED · 86/100 drift`**:

1. **Create a Confluence Page** titled **`Payments Webhook Gateway v2 Spec`**:
   - Paste these bullet points:
     - `Webhook status endpoints MUST remain strictly read-only without POST write handlers.`
     - `Webhook retry timeout MUST NOT exceed 5s across downstream gateways.`
     - `Inbound payload limit MUST stay <= 256 KB.`
     - `Handlers MUST validate HMAC-SHA256 signatures before parsing JSON payloads.`
2. **Create Blocker Jira Task (`B`):**
   - Summary: `Provision KMS signing key rotation policy` (leave status `To Do`).
3. **Create Feature Jira Story (`A`):**
   - Summary: `Implement Payments Webhook Gateway v2`
   - Description bullets:
     - `Webhook status endpoints keep retry timeout <= 5000ms.` *(normalized cleanly against `5s` — zero false positive)*
     - `Inbound payload limit stays <= 256 KB.` *(intentionally omit `HMAC-SHA256`)*
   - Link **Web link** -> URL of the Confluence page from Step 1.
   - Link **Work item** (`is blocked by`) -> Issue `B` from Step 2.
   - Add a **Comment** on Story `A`:
     > `Update from sync: Let us bump webhook retry timeout to 30s and enable a POST write route on the status endpoint. Also add mandatory weekly CSV email digest export.`
4. **Verify All 3 Surfaces Immediately:**
   - **Jira Issue Panel (`View app actions -> SpecGuard Drift & Blockers`):** Shows **`BLOCKED · 86/100 drift`**, **`CRITICAL` Polarity Contradiction** (`read-only` vs `POST write`), **`HIGH` Threshold Mismatch** (`5s` vs `30s`), **`MEDIUM` Missing Obligation** (`HMAC-SHA256`), **`MEDIUM` Comment Scope Creep** (`weekly CSV`), and active upstream blocker `B`.
   - **Confluence Spec Page (`SpecGuard Check` byline):** Shows `4 parsed clauses`, Story `A` linked, and `BLOCKED · 86/100`.
   - **Atlassian Rovo Chat:** Open Rovo -> select **`SpecGuard`** -> ask:
     `Check <ISSUE_KEY_A> for spec drift vs Confluence and trace blockers.`

---

## Exposed Read-Only MCP Tools (`rovo:mcp`)

| Tool Key | Input | Output |
|---|---|---|
| `compare-spec-drift` | `issueKey`, optional `confluencePageId` | `readinessStatus`, `driftScore (0..100)`, verbatim Spec vs. Issue/Comment evidence cards, citations |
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
