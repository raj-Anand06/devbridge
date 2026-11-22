# DevBridge MCP

A governed MCP server that gives AI coding assistants safe, workspace-scoped access to GitHub and Vercel, with approvals and an audit trail for anything risky.

DevBridge sits between MCP clients (VS Code agents, Cursor, Claude Code, Codex) and your developer tools. Agents call one remote HTTP endpoint with a workspace token. DevBridge checks who is calling, applies rate limits, reads from the provider using an encrypted workspace credential, and returns only bounded, safe metadata. A web dashboard is where people connect providers, issue tokens, review approvals and inspect the audit ledger.

## What you can do

- **Connect GitHub and Vercel:** link GitHub through OAuth (PKCE) and Vercel with an API token. Credentials are encrypted per workspace and never shown again.
- **Give your agent read-only context:** list repositories, branches, recent commits and pull requests, and look up Vercel projects, teams and deployment status from any MCP client.
- **Issue MCP tokens for your IDE:** create read-scoped tokens that are shown once, expire after 90 days and can be revoked at any time.
- **Put risky actions behind a second person:** an agent can request a preview deployment. Another Owner or Admin approves or rejects it in the dashboard, and the approved request can be reserved exactly once.
- **Recover safely from uncertain outcomes:** executions with an unknown result are resolved by a read-only reconciliation check. They are never retried as a write.
- **Audit everything:** every change lands in a hash-chained, per-workspace ledger. You can verify the chain and download a one-time CSV export.
- **Run a team workspace:** use the Owner, Admin, Member and Viewer roles, one-time invite links and a versioned workspace policy.

People sign in to the dashboard with GitHub. Agents authenticate with a `devbridge_mcp_...` bearer token that is tied to one workspace and one member. Provider-changing actions follow a request → approve → reserve flow, and the requester can never approve their own request. DevBridge does not yet perform any provider write: the deployment flow stops at a reserved execution (see Roadmap below).

---

## 🛠️ Tech Stack

### Backend / MCP
| Technology | Purpose |
|------------|---------|
| **Next.js 16 (App Router)** | Route handlers, server actions and the dashboard |
| **@modelcontextprotocol/sdk 1.29** | Stateless Streamable HTTP MCP server |
| **TypeScript 5.9 + Zod 4** | Typed code, tool input schemas and env validation |
| **NextAuth 4 (GitHub provider)** | Dashboard sign-in with JWT sessions |
| **Node `crypto`** | AES-256-GCM encryption and HMAC-SHA256 token digests |

### Data
| Technology | Purpose |
|------------|---------|
| **PostgreSQL on Neon** | System of record: workspaces, tokens, approvals, executions, audit |
| **Prisma 7 + `@prisma/adapter-neon`** | ORM, migrations and serializable transactions |
| **Upstash Redis + `@upstash/ratelimit`** | MCP rate limits and provider circuit breaker |

### Frontend / Dashboard
| Technology | Purpose |
|------------|---------|
| **React 19** | Server and client components |
| **Tailwind CSS 4** | Styling |
| **lucide-react** | Icons |

### Testing
| Technology | Purpose |
|------------|---------|
| **Vitest 4** | Unit tests (Node environment) |
| **fast-check 4** | Property-based tests |
| **ESLint 9 + eslint-config-next** | Linting |

---

## 🚀 Quick Start

### Prerequisites
- Node.js `>=22.12.0 <23` (from `engines` in `package.json`)
- A Neon PostgreSQL database (pooled and direct connection strings)
- A GitHub OAuth app for dashboard login, and optionally a second one for the provider connection
- Upstash Redis. This is optional in development and required in preview and production.
- Optional: a Vercel API token for the Vercel read tools

### Setup

```bash
git clone https://github.com/raj-Anand06/devbridge.git
cd devbridge
npm install
cp .env.example .env.local
npm run env:bootstrap:local
npm run db:generate:local
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

- `env:bootstrap:local` fills empty local values in `.env.local`: `NEXTAUTH_SECRET`, the AES key, and the token, auth-identity and rate-limit peppers. It refuses to run when `DEVBRIDGE_ENVIRONMENT=production`.
- Before migrating, set `DATABASE_URL`, `DIRECT_URL` and the GitHub login variables in `.env.local`.
- `db:seed:local` creates a `demo` workspace (override with `DEVBRIDGE_SEED_WORKSPACE_SLUG`), an Owner, a default policy and the first audit event. It prints a **one-time local MCP token**. To sign in to the dashboard as the seeded Owner, set `DEVBRIDGE_SEED_GITHUB_PROVIDER_ACCOUNT_ID` to your numeric GitHub account ID before seeding. Otherwise, sign in and create a workspace at `/onboarding`.
- The app runs at `http://localhost:3000`.

### Environment Variables

Copy `.env.example` to `.env.local`:

```env
# Required
DEVBRIDGE_ENVIRONMENT=development
NEXT_PUBLIC_APP_URL=http://localhost:3000
DATABASE_URL=postgresql://...pooled...
DIRECT_URL=postgresql://...direct...

# Auth (dashboard login)
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=generated_by_bootstrap
GITHUB_LOGIN_CLIENT_ID=your_login_app_client_id
GITHUB_LOGIN_CLIENT_SECRET=your_login_app_client_secret

# Providers (GitHub connection OAuth; falls back to the login app when empty)
GITHUB_PROVIDER_CLIENT_ID=your_provider_app_client_id
GITHUB_PROVIDER_CLIENT_SECRET=your_provider_app_client_secret
GITHUB_PROVIDER_CALLBACK_URL=http://localhost:3000/api/providers/github/callback

# Redis (optional in development, required in preview/production)
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_token

# Security keys (generated by npm run env:bootstrap:local)
DEVBRIDGE_ACTIVE_ENCRYPTION_KEY_VERSION=1
DEVBRIDGE_ENCRYPTION_KEY_V1=base64_32_byte_key
DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION=1
DEVBRIDGE_TOKEN_PEPPER_V1=random_secret
DEVBRIDGE_ACTIVE_AUTH_IDENTITY_PEPPER_VERSION=1
DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1=random_secret
DEVBRIDGE_ACTIVE_RATELIMIT_PEPPER_VERSION=1
DEVBRIDGE_RATELIMIT_PEPPER_V1=random_secret

# Optional
DEVBRIDGE_SERVICE_VERSION=
DEVBRIDGE_SEED_WORKSPACE_SLUG=
DEVBRIDGE_SEED_WORKSPACE_NAME=
DEVBRIDGE_SEED_OWNER_NAME=
DEVBRIDGE_SEED_GITHUB_PROVIDER_ACCOUNT_ID=
```

All URLs must use HTTPS unless they point to `http://localhost`. Variables are validated at runtime with Zod.

`.env.example` also contains placeholders for planned features (webhooks, cron, Sentry, audit signing, Vercel and Jira OAuth). The app does not read them yet.

**Deploy notes:**
- The routes run on the Node.js runtime and are designed for Vercel, with Neon and Upstash per environment.
- The app uses the pooled `DATABASE_URL` through the Neon adapter. Prisma CLI commands use `DIRECT_URL` (see `prisma.config.ts`).
- Set `DEVBRIDGE_ENVIRONMENT` to `preview` or `production` outside local development. In those modes a missing or unreachable Redis fails closed, and the development-only helpers (simulated provider outcome, "Dev approve") are disabled.
- `NEXT_PUBLIC_APP_URL` must match the public host. The MCP transport only accepts that host and origin.
- `npm run build` runs `prisma generate` (loading `.env.local` if present) before `next build`.

### Connect an MCP client

Create a token on the dashboard **MCP Tokens** page (or use the one printed by the seed), then point your client at `/api/mcp`. The repo ships a VS Code config at `.vscode/mcp.json` that prompts for the token:

```json
{
  "inputs": [
    { "type": "promptString", "id": "devbridge-local-token", "description": "DevBridge local MCP token", "password": true }
  ],
  "servers": {
    "devbridge-local": {
      "type": "http",
      "url": "http://localhost:3000/api/mcp",
      "headers": { "Authorization": "Bearer ${input:devbridge-local-token}" }
    }
  }
}
```

The endpoint accepts `POST` only, runs stateless (no MCP session IDs) and returns JSON responses. The header must be `Authorization: Bearer devbridge_mcp_<secret>`.

---

## 📁 Project Structure

```
devbridge/
├── prisma/
│   ├── schema.prisma              # Data model (15 models)
│   ├── migrations/                # 5 SQL migrations
│   └── seed.mjs                   # Demo workspace, owner, policy, one-time MCP token
├── scripts/
│   ├── bootstrap-local-secrets.mjs      # Fills local keys/peppers in .env.local
│   └── enable-local-provider-policy.mjs # Enables github/vercel/mongodb read policy for a workspace
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── mcp/               # MCP endpoint
│   │   │   ├── health/            # Readiness probe
│   │   │   ├── auth/[...nextauth]/  # GitHub dashboard login
│   │   │   ├── providers/github/  # Provider OAuth start + callback
│   │   │   └── workspaces/[slug]/audit-export/  # One-time CSV download
│   │   ├── (dashboard)/w/[slug]/  # Workspace dashboard pages + server actions
│   │   ├── login/  onboarding/  invite/[token]/
│   │   └── page.tsx               # Landing page
│   ├── components/dashboard/      # Shell and page frame components
│   ├── lib/                       # Env validation, error registry and REST mapping
│   └── server/
│       ├── mcp/                   # handler.ts (tool registration), tools.ts (catalog)
│       ├── auth/                  # MCP bearer auth, NextAuth options, sessions
│       ├── tenant/                # TenantContext and dashboard tenant resolution
│       ├── providers/             # GitHub/Vercel read adapters, OAuth, circuit breaker
│       ├── repositories/          # Prisma data access (approvals, executions, audit, ...)
│       ├── security/              # Encryption, HMAC, token/invite/export tokens, redaction
│       ├── rate-limit/  redis/  db/  health/  http/  logging/
│       └── audit/                 # Audit export cookie name
├── .vscode/mcp.json               # VS Code MCP client config
└── vitest.config.mts
```

---

## 🔌 MCP Tools

**Status** reflects `src/server/mcp/handler.ts`:
- **Implemented:** registered and working.
- **Simulated:** registered, but runs a local or fake path instead of a provider call.
- **Planned:** listed in the `tools.ts` catalog but not registered.

**Approval** is the tool's `requiresApproval` flag.

### Core
| Tool | Risk | Approval | Status | Description |
|------|------|----------|--------|-------------|
| `health_check` | low | No | Implemented | Readiness summary (whether the database and Redis are configured) |
| `list_provider_connections` | low | No | Implemented | Safe metadata for the workspace's provider connections |

### GitHub
| Tool | Risk | Approval | Status | Description |
|------|------|----------|--------|-------------|
| `get_github_authenticated_user` | low | No | Implemented | Login, account type and scopes of the connected GitHub account |
| `get_github_repository` | low | No | Implemented | Safe metadata for one repository |
| `list_github_repositories` | low | No | Implemented | Up to 50 repositories (sortable) |
| `list_github_repository_branches` | low | No | Implemented | Up to 100 branch names with protection state |
| `list_github_recent_commits` | low | No | Implemented | Up to 50 commits: 12-char SHA, timestamp, author login (no messages or diffs) |
| `list_github_pull_requests` | low | No | Implemented | Up to 50 PRs: number, state, draft, author, timestamps (no titles or bodies) |

### Vercel / Deployments
| Tool | Risk | Approval | Status | Description |
|------|------|----------|--------|-------------|
| `get_vercel_connection_status` | low | No | Implemented | Connection readiness from DevBridge records (no Vercel call) |
| `list_vercel_projects` | low | No | Implemented | Projects visible to the encrypted API token (optional team scope) |
| `list_vercel_teams` | low | No | Implemented | Teams visible to the encrypted API token |
| `get_vercel_deployment_status` | low | No | Implemented / Simulated | Real Vercel read when an API-token connection is `connected`. Otherwise it derives status from local approval and execution records |
| `reconcile_vercel_deployment_status` | medium | No | Implemented / Simulated | Resolves an uncertain execution from the status read above. Never repeats a write |
| `list_deployment_activity` | low | No | Implemented | Preview-deployment approvals with their latest execution |
| `request_preview_deployment_approval` | high | Yes | Implemented | Creates a pending approval (30-minute expiry). Makes no provider call |
| `reserve_preview_deployment_execution` | high | Yes | Implemented | Reserves one idempotent execution for an approved request. Makes no provider call |
| `simulate_preview_deployment_provider_outcome` | high | Yes | Simulated | Development only. Drives claim, boundary and outcome with a deterministic fake. Not in `tools.ts` |

### Audit & Executions
| Tool | Risk | Approval | Status | Description |
|------|------|----------|--------|-------------|
| `list_execution_records` | low | No | Implemented | Latest 50 execution records (no inputs or payloads) |
| `list_audit_events` | low | No | Implemented | Latest 100 audit events with hash prefixes |
| `abort_reserved_execution_before_provider` | high | Yes | Implemented | Moves a reserved, unclaimed execution to `aborted_pre_boundary` |

### Planned
| Tool | Risk | Approval | Status | Description |
|------|------|----------|--------|-------------|
| `trigger_preview_deployment` | high | Yes | Planned | Real Vercel preview deployment through the provider-write harness |
| `run_readonly_database_query` | medium | No | Planned | Read-only MongoDB inspection query |

Every registered tool validates its input with Zod and carries MCP annotations (`readOnlyHint`, `idempotentHint`, …) plus `devbridge/risk` and `devbridge/schemaVersion` metadata. Provider errors come back as structured `{ code, message, request_id, retry_classification, recovery_action }` objects. Raw provider bodies are never returned.

### API Endpoints
| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/mcp` | MCP endpoint (bearer token, rate limited). `GET` returns `405` |
| `GET` | `/api/health` | `200 ready` or `503 degraded`, based on DB/Redis configuration |
| `GET`, `POST` | `/api/auth/[...nextauth]` | NextAuth GitHub sign-in |
| `GET` | `/api/providers/github/start?workspace=<slug>` | Starts GitHub provider OAuth (PKCE, signed state cookie) |
| `GET` | `/api/providers/github/callback` | Exchanges the code, verifies the user, stores the encrypted token |
| `GET` | `/api/workspaces/<slug>/audit-export` | Single-use CSV download (Owner, cookie-held ticket) |

Dashboard pages live under `/w/<slug>/`:
- `overview`, `providers`, `github`, `mcp-tokens`, `approvals`, `activity`
- `reconciliation` (shown as "Recovery"), `deployments`, `usage`, `audit`
- `settings/members`, `settings/general`, `settings/security` (placeholder)

Other pages: `/login`, `/onboarding` and `/invite/<token>`.

---

## 🧾 Governed Execution & Audit

DevBridge treats any provider-changing action as something that must be approved, recorded and never repeated by accident.

### What's enforced
- ✅ **Separation of duty:** approval decisions come from an active Owner or Admin who is not the requester.
- ✅ **Request binding:** each approval is bound to a tool, a provider connection, a target hash and a redacted-input hash. A reservation with different inputs is rejected with `IDEMPOTENCY_CONFLICT`.
- ✅ **Approval expiry:** approvals expire after 30 minutes by default (120 minutes at most). Expired requests cannot be approved or reserved.
- ✅ **Idempotent reservation:** idempotency keys are hashed and unique per workspace and tool. A retry with the same key replays the existing execution.
- ✅ **Durable provider claim:** a claim (`providerClaimedAt`) is written before any write adapter may run, and the approval is consumed in that same transaction. If a crash happens after the claim, the execution must be reconciled. It is never re-run.
- ✅ **Unknown outcomes:** uncertain results become `PROVIDER_OUTCOME_UNKNOWN` (`reconciliation_required`). Only read-only evidence can move them to `reconciled_succeeded`, `reconciled_failed` or `reconciliation_unresolved`.
- ✅ **Hash-chained audit:** every mutation appends an audit event in the same transaction. Each event stores a per-workspace sequence number, the previous event's hash and its own SHA-256 hash.
- ✅ **Bounded chain verification:** the Owner/Admin verifier checks sequence continuity and previous-hash links over the newest 500 events. If the ledger is larger, it reports `partial_verified`.
- ✅ **Owner-only CSV export:**
  - optional event-type filter and date range of up to 31 days
  - at most 2,000 events
  - a 15-minute single-use ticket held in an HttpOnly cookie
  - secret-like payload keys redacted again at export time

### How an approval flows
1. An agent calls `request_preview_deployment_approval` with `project`, `git_ref` and `reason`. A pending, high-risk approval and an `approval.requested` audit event are created.
2. A different Owner or Admin opens **Approvals** in the dashboard and approves or rejects the request (`approval.approved` / `approval.rejected`).
3. The agent calls `reserve_preview_deployment_execution` with the approval ID, an idempotency key and the same inputs. One `reserved` execution is created (`execution.reserved`).
4. A future write adapter would run through `executeReservedProviderWriteOnce`. That step claims the execution, consumes the approval, calls the provider at most once and records `succeeded`, `failed_known` or `unknown`. Today only the development simulator uses this path.
5. If the outcome is unknown, an Owner or Admin runs reconciliation from **Recovery** (or the agent calls `reconcile_vercel_deployment_status`). A reserved, unclaimed execution can instead be aborted with `abort_reserved_execution_before_provider`.

### Why it matters
- **No silent double writes:** a provider call happens at most once per approved intent, even across retries and crashes.
- **Humans stay in the loop:** an agent can propose a risky action but cannot approve it.
- **Evidence you can check:** the ledger shows who did what, in order. Tampering with links or sequence numbers is detectable.
- **Safe failure modes:** uncertainty leads to reconciliation, never to a blind retry.

---

## 🔐 Security

- **Hashed tokens:**
  - MCP tokens (`devbridge_mcp_` + 32 random bytes) are stored only as HMAC-SHA256 digests with a versioned pepper. The raw token is shown once.
  - Invitation and audit-export tickets use the same scheme.
  - Dashboard GitHub identities are stored as peppered HMAC hashes of the provider subject.
  - Sessions carry no email address or avatar.
- **Live authorization on every call:** each MCP request checks the token's expiry and revocation, that the workspace is `active`, and that the token owner is still an active member.
- **Encrypted credentials:**
  - GitHub OAuth tokens and Vercel API tokens (plus the optional team ID) use AES-256-GCM with a random 12-byte IV and a key version.
  - Additional authenticated data binds each ciphertext to its workspace, provider and connection.
  - Credentials are decrypted only in memory, inside the read adapter.
- **OAuth separation:**
  - Dashboard login and provider connection use separate GitHub OAuth app settings.
  - The provider flow uses PKCE (S256), a 10-minute HMAC-signed HttpOnly state cookie and `state` verification.
  - It requests only the `read:user` scope.
- **Tenant isolation:**
  - Every query is filtered by `workspaceId`.
  - Unknown and unauthorized workspace slugs both return the same "not found" response.
  - Provider management (Owner/Admin and workspace policy), token creation (Owner/Admin, or Member when policy allows) and policy edits (Owner) are re-checked inside serializable transactions.
- **Fail-closed behaviour:**
  - In preview and production, a missing or unavailable Redis returns `RATE_LIMIT_SERVICE_UNAVAILABLE` (rate limiter) or `PROVIDER_UNAVAILABLE` (circuit breaker).
  - A missing pepper or database configuration returns `CONFIGURATION_INVALID`.
  - Development has an explicit in-memory rate-limit fallback.
- **Host/origin controls:** the MCP transport enables DNS-rebinding protection and accepts only the host and origin of `NEXT_PUBLIC_APP_URL` (falling back to `NEXTAUTH_URL`, then `http://localhost:3000`).
- **Safe errors and output:**
  - Errors map to a fixed registry of 22 codes with safe messages, so unexpected errors never expose message, stack or cause.
  - Provider responses are parsed into small allowlisted shapes.
  - Responses set `cache-control: no-store` and an `x-devbridge-request-id` header.
- **Rate limits and circuit breaker:**
  - MCP admission allows 60 requests per minute per token and 600 per minute per workspace (Upstash sliding windows).
  - GitHub list reads use a Redis circuit breaker scoped to workspace, connection and operation. Five transient failures in 60 seconds open it for 30 seconds, and the first call after that is the only half-open probe.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    Agent["MCP client<br/>(VS Code, Cursor, Claude Code)"] -->|"POST /api/mcp<br/>Authorization: Bearer"| Handler["handleMcpRequest"]
    Handler --> Auth["authenticateMcpBearer<br/>HMAC digest lookup, expiry,<br/>workspace + membership checks"]
    Auth --> RL["enforceMcpAdmissionRateLimit<br/>60/min token, 600/min workspace"]
    RL --> Server["Per-request McpServer<br/>Streamable HTTP, stateless,<br/>DNS-rebinding protection"]
    Server --> Tools["Tool handlers<br/>(TenantContext)"]
    Tools --> Repos["Repositories<br/>approvals, executions, audit,<br/>provider connections"]
    Repos --> Prisma["Prisma + Neon adapter"] --> PG[("Neon PostgreSQL")]
    Tools --> GH["GitHub read adapter"]
    Tools --> VC["Vercel read adapter"]
    GH -->|"list reads via circuit breaker"| Redis[("Upstash Redis")]
    RL --> Redis
    GH --> GitHubAPI["api.github.com"]
    VC --> VercelAPI["api.vercel.com"]
    GH -. "decrypt credential" .-> Repos
    VC -. "decrypt credential" .-> Repos

    Browser["Dashboard user"] -->|"GitHub sign-in"| NextAuth["NextAuth (JWT)"]
    Browser --> Pages["/w/[slug] pages +<br/>server actions"]
    Pages --> Tenant["resolveDashboardTenant"] --> Repos
    Browser -->|"/api/providers/github/start"| OAuth["GitHub provider OAuth<br/>PKCE + signed state"] --> Repos
```

- **MCP path:** `src/app/api/mcp/route.ts` hands off to `src/server/mcp/handler.ts`. Every request creates a fresh `McpServer`, registers the tools for the resolved tenant and closes the server after responding.
- **Dashboard path:** every workspace page and server action resolves the tenant from the NextAuth session through `resolveDashboardTenant`, then calls the same repositories the MCP tools use.
- **Providers:** the read adapters in `src/server/providers` load and decrypt the workspace credential, call fixed provider endpoints and return bounded safe fields. GitHub list reads go through the circuit breaker. The single-item GitHub reads and the Vercel reads do not.

### Data model

| Model | Holds |
|-------|-------|
| `User`, `AuthIdentity` | Users and peppered hashes of their GitHub login subjects |
| `Workspace`, `WorkspaceMember` | Tenants (with lifecycle status) and role memberships with an authorization version |
| `WorkspacePolicy` | Immutable policy versions: rollout stage, enabled provider kinds, tool categories, Member self-token flag |
| `WorkspaceInvitation` | One-time invite digests, role, expiry and status |
| `ProviderConnection` | Provider kind, status, label, external identity hash, encrypted credentials, credential version |
| `McpToken` | Token digest, pepper version, prefix, scopes, expiry, last use, revocation |
| `ApprovalRequest` | Tool, risk, status, safe summary, target and input hashes, expiry and decision times |
| `ExecutionRecord` | Idempotency key hash, state machine (12 states), provider claim and boundary times, safe result |
| `AuditEvent` | Per-workspace sequence, event type, actor, safe payload, previous hash, event hash |
| `AuditExport`, `AuditVerification` | Export tickets (digest only) and verification checkpoints |
| `ReleaseRecord`, `AuthSecurityEvent` | Reserved for release tracking and auth security events (planned) |

---

## 🧪 Development

```bash
npm test
```

```bash
npm run test:watch
```

```bash
npm run lint
```

```bash
npm run typecheck
```

There are **13 test cases in 3 files** (Vitest, Node environment, `src/**/*.test.ts`). Two of them are fast-check property tests.

| File | Cases | Covers |
|------|-------|--------|
| `src/lib/errors/map-to-rest.test.ts` | 3 | The error registry is complete and maps safely. Unexpected errors never leak message or stack. Only explicit safe details are serialized (property test) |
| `src/server/providers/vercel/read-adapter.test.ts` | 4 | Uses the `v6/deployments` endpoint. An explicit team slug overrides the stored team ID. Conflicting team scope is rejected before any fetch. A Vercel `400` is normalized. Generated slugs never mix with the stored team ID (property test) |
| `src/server/repositories/executions.test.ts` | 6 | Pre-boundary abort and refusal after the boundary. Approval-backed reservation, idempotent replay, target-hash mismatch, and losing the approval race |

All tests mock Prisma and `fetch`, so they need no database, credentials or network.

### Scripts

| Script | What it does |
|--------|--------------|
| `dev` | `next dev --webpack` |
| `build` / `start` | `prisma generate` + `next build` / `next start` |
| `lint` | `eslint .` |
| `typecheck` | `tsc --noEmit` |
| `test` / `test:watch` | `vitest run` / `vitest` |
| `env:bootstrap:local` | Generate missing local secrets in `.env.local` |
| `db:generate` / `db:generate:local` | `prisma generate` (the `:local` variant loads `.env.local`) |
| `db:migrate:dev` / `db:migrate:dev:local` | `prisma migrate dev` |
| `db:migrate:deploy` / `db:migrate:local` | `prisma migrate deploy` |
| `db:studio` / `db:studio:local` | `prisma studio` |
| `db:seed` / `db:seed:local` | Run `prisma/seed.mjs` (refuses in production) |

To enable the read policy for GitHub, Vercel and MongoDB on an existing local workspace, run `node --env-file=.env.local scripts/enable-local-provider-policy.mjs <slug>`.

---

## 🐛 Troubleshooting

| Issue | Solution |
|-------|----------|
| `AUTH_REQUIRED` / `TOKEN_INVALID` / `TOKEN_EXPIRED` (401) | Send `Authorization: Bearer devbridge_mcp_...` with a valid token. Tokens expire after 90 days; create a new one on **MCP Tokens** |
| `RATE_LIMITED` (429) | More than 60 requests per minute per token or 600 per workspace. Wait for `retry_after_ms` |
| `RATE_LIMIT_SERVICE_UNAVAILABLE` (503) on every call | Redis is missing or unreachable in `preview`/`production`. Configure Upstash, or use `DEVBRIDGE_ENVIRONMENT=development` locally |
| `CONFIGURATION_INVALID` (503) | A required setting is missing (token pepper, `DATABASE_URL`, GitHub provider client ID/secret). URLs must be HTTPS unless they point to localhost |
| GitHub OAuth callback fails | Check that the OAuth app callback matches `GITHUB_PROVIDER_CALLBACK_URL` and restart the flow from the same origin (the state cookie lasts 10 minutes) |
| GitHub tools return `NOT_FOUND` | No `connected` GitHub OAuth connection exists for the workspace. Connect GitHub on **Providers** |
| MCP client is rejected before any tool runs | DNS-rebinding protection is on. `NEXT_PUBLIC_APP_URL` must match the host and origin the client uses |
| Approve/Reject buttons are disabled | You requested the approval yourself, or you are not an Owner/Admin. In development, use **Dev approve** |

---

## 🗺️ Roadmap

- **Provider writes:** wire `trigger_preview_deployment` to real Vercel preview deployments through the existing claim-once write harness.
- **More providers:** MongoDB read-only queries (`run_readonly_database_query`), Jira, and Vercel OAuth.
- **Policy at call time:** enforce token scopes and workspace tool categories on every MCP call and filter tool discovery by policy.
- **Stronger audit:** recompute event hashes during verification, signed checkpoints, and retention jobs.
- **Observability:** Sentry, webhooks and scheduled jobs.
- **Wider tool catalog:** issue trackers, code search and file reads, CI runs, deployment logs, promotion and rollback.

---

## 📄 License

No license has been specified for this repository.
