# Forward Loop architecture decisions

Proposed defaults for the [pilot](plan.md). The [original Mac Studio AI development environment proposal](mac-studio-ai-development-environment.md) retain the earlier options.

## Ownership and deployment

- **OneBitForward/platform** holds the portfolio plan and eventually independently deployable products under `products/`, shared UI and API contracts under `packages/`, and product CI. Keep product-specific instructions, runbooks and tests beside each product.
- **OneBitForward/forward-loop** is a proposed separate private repository for the dashboard, adapters, job runner, policies, prompts and evaluations. Keep its database, secrets and backups outside Git. Product builds never import the harness or need it online.
- **The Mac** hosts a single local TypeScript service with a React dashboard, SQLite and a separate worker process. Start on loopback with authenticated owner sessions and request forgery protection. Use a private network for remote access later. Keep production workloads, alert delivery and durable product events independent of the Mac. Pull events using a saved cursor after reconnecting.
- **The boundary** is a versioned product manifest listing product ID, repository, allowed paths, named checks, environments, metrics and runbook links. Resolve names against trusted harness configuration. Product files cannot grant permissions or supply arbitrary commands. Exchange redacted signals in and approved tasks out as described in [review.md](review.md).

Before consolidation, inventory owners, history, secrets, licenses, data stores, domains and deploy jobs. Import one repository with history on a trial branch. Compare builds and staging behavior. Keep the original deployment available until cutover is verified. Leave products separate where contributors require different read access.

## Tool choices

| Question | Starting choice and reason |
| --- | --- |
| Coding agent | Use Codex CLI first to minimize setup. Compare Claude Code on the same saved tasks if quality stalls. Add Cursor, Copilot or Antigravity only for a specific editing or browser need. Measure accepted results, intervention time and total cost. |
| Local models | Start with rules for routing and digests. Benchmark a small quantized model through Ollama on redacted classification and summary cases before trying 32B. Measure memory pressure alongside browser and builds. Context7 is an optional documentation source. Check dependency versions and exclude private context. |
| Execution | One task per branch and worktree. Run untrusted builds in a disposable restricted environment with explicit network access and test credentials. Worktrees only isolate files. Use Playwright with fresh profiles, synthetic users and scrubbed traces. |
| UI and language | Share React accessibility primitives, spacing, typography and interaction patterns. Theme color, imagery and voice per product. Use concise controlled English for runbooks, with one action per step and expected results. Keep product copy natural. |
| Backend and DDD | Retain Reminders’ TypeScript, Express, Firebase and MongoDB stack for the pilot. Use TypeScript for new services by default. Choose Python for model tooling or Go for measured worker bottlenecks. Start with modules for scheduling, delivery and entitlements. Split services only for independent scaling or isolation. |
| Hosting | Keep existing deployments during validation. For a new always-on API and worker, trial a managed container host such as Cloud Run with explicit worker scheduling and managed storage. Compare idle cost, region, recovery and operational effort before provisioning. Consider static hosting for editorial sites. Avoid a multi-cloud baseline. |
| Notifications | Start with a dashboard digest. Later send opt-in WhatsApp summaries per project with links to authenticated decisions. Keep secrets, commands and approvals out of chat. |

## Agent access and money

Keep admin, support and harness interfaces private. Publish stable, versioned APIs for validated workflows. Document discovery, examples, errors, quotas, retry behavior and idempotency in OpenAPI and agent instructions. Provide a sandbox. Use indexable pages, structured metadata and optional llms.txt where useful. Measure successful discovery and task completion.

Use managed human sign-in. Verify identity server-side and enforce tenant and object ownership per operation. Give agents separate revocable identities and short-lived scoped tokens through delegated OAuth. Test denied access across accounts. Start with create, inspect and cancel reminder. Require explicit owner delegation for account creation and purchases.

Trial Stripe hosted checkout in test mode after price validation. Bind entitlements to verified, deduplicated payment events and reconcile refunds. Require human approval for each live purchase initially. Before any delegated spending, enforce merchant, amount, expiry and cumulative limits with atomic reservations. Fail closed if budget state is unavailable.

## Delivery and operations

1. Map changed paths to products and transitive dependents. Always run policy checks. Run everything for unknown paths, shared build changes and nightly verification. Target 90% changed-line coverage in core logic, plus contract, integration, browser, timezone, concurrency and recovery tests. Coverage alone cannot authorize release.
2. Require independent architecture and security review, secret and dependency scans and passing CI. Enable Dependabot PRs. Let the worker address review comments within scope for two attempts, then escalate. Start with manual merge. Later allow explicitly approved low-risk patch classes after checks. Require specialist review for identity, payments, destructive migrations and security exceptions.
3. Show the owner a design diff, preview, risk summary, cost and recovery procedure. Separate task approval from merge, deployment, migration, publication and spending authority. Keep production credentials in protected deployment jobs. Use staged rollout, backwards-compatible migrations and a tested previous release.
4. Correlate structured logs, traces and metrics by product, release and opaque request ID. Track schedule acceptance, queue age, delivery lateness, failures, duplicate sends and cost. Distinguish provider acceptance from confirmed receipt. Run an external synthetic check. Page on missed or duplicate test sends, pause affected jobs and reconcile uncertain deliveries before retrying.
5. Set per-job time, retry and token limits. Reserve paid usage before dispatch and stop on exhaustion. Treat cloud budget alerts as warnings. Disable unbounded provisioning and apply quotas. Provide an owner kill switch for new work and cancellation of active runs.
6. Minimize personal data, redact before storage, document consent and deletion, and start with 30-day redacted evidence retention pending review. Use separate credentials per environment, rotate on exposure and test revocation. Encrypt daily backups off-device, test restoration before launch and quarterly, and agree acceptable data loss and downtime before live traffic.
