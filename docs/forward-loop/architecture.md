# Forward Loop architecture decisions

The [plan](plan.md) defines the harness pilot. The [original product and harness sketch](../notes/initial-personal-notes.md) and [original Mac architecture notes](../notes/original-mac-architecture.md) are historical source material.

## Repository and deployment boundaries

The private [forward-loop repository](https://github.com/OneBitForward/forward-loop) owns the dashboard, decision history, policy, task export and worker. The platform monorepo owns product implementations, the portfolio plan and shared design system. The proposed product and design system paths are `products/` and `packages/design-system/`. The harness dashboard can consume a versioned design-system release. Products keep running independently of the harness.

Separate repository access allows product contributors to work without access to harness source or policy. When a contract changes, version it and verify compatibility in both repositories. Review changes to worker permissions in the harness, and scope credentials separately for each deployment.

- **The Mac** hosts a single local TypeScript service with a React dashboard, SQLite and a separate worker process. Start on loopback with authenticated owner sessions and request forgery protection. Use a private network for remote access later. Keep production workloads, alert delivery and durable product events independent of the Mac. Pull events using a saved cursor after reconnecting.
- **The boundary** is a versioned product manifest listing product ID, repository, allowed paths, named checks, environments, metrics and runbook links. Resolve names against trusted harness configuration. Product files cannot grant permissions or supply arbitrary commands. Exchange redacted signals in and approved tasks out as described in [review.md](review.md).

For any later migration of an existing product, inventory owners, history, secrets, licenses, data stores, domains and deploy jobs. Import one repository with history on a trial branch. Compare builds and staging behavior. Keep the original deployment available until cutover is verified. Leave products separate where contributors require different read access.

## Tool choices

| Question | Starting choice and reason |
| --- | --- |
| Coding agent | Use one coding agent at a time. Codex CLI is the current choice. The Product Director can select a replacement after evaluating representative tasks. Keep task inputs, acceptance checks and evidence portable. |
| Local models | Use local models for routine, bounded work such as classifying redacted reports or drafting a cited digest. Compare with accepted examples for correctness, omissions, privacy, latency, resource use and cloud tokens saved. Enable a task only when its quality, security, maintainability and efficiency meet the same bar. Route uncertain cases to the active coding agent or the Product Director. |
| Execution | One task per branch and worktree. Run untrusted builds in a disposable restricted environment with explicit network access and test credentials. Worktrees only isolate files. Use Playwright with fresh profiles, synthetic users and scrubbed traces. |
| UI and language | Share React accessibility primitives, spacing, typography and interaction patterns. Theme color, imagery and voice per product. Use concise controlled English for runbooks, with one action per step and expected results. Keep product copy natural. |
| Domain-driven design | Apply the same domain vocabulary and bounded contexts across frontend and backend. For the harness, model evidence, proposals and review decisions explicitly. The UI presents valid actions for the current revision. The service enforces authorization and decision invariants. Keep domain rules testable independently of React, transport and storage. Choose the new product stack with its specification. |
| Hosting | Run the harness pilot locally. Use the [domain and hosting inventory](../setup/domains-and-hosting.md) to compare deployment options against each workload and record the Product Director’s choice before provisioning. |
| Notifications | Build per-project digests and blocking questions into the first pilot. Simulate WhatsApp delivery and reply routing locally, then verify the live channel on the Director’s phone. Use authenticated review for approvals. See the [harness implementation inventory](https://github.com/OneBitForward/forward-loop/pull/1). |

## Credentials

Use 1Password for passwords, application secrets and SSH keys. Use secret references for runtime configuration and the 1Password SSH agent for SSH operations. Keep values out of the repository, logs and fixtures. The existing GitHub HTTPS login already supports supervised PR work. See the [Mac toolchain](../setup/mac-toolchain.md).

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
