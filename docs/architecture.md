# Product architecture

Principles for the products in this repository. The harness (OneBit Studio) has its own design in the [studio repository](https://github.com/OneBitForward/studio).

## Stack (approved 2026-12-28)

The Product Director approved this stack.

- TypeScript end to end.
- React for the UI.
- Cloudflare for hosting.
- Cloudflare D1 first, with Postgres only when a product needs it.
- Stripe for payments.

Each product lives on its own subdomain of the company domain. See [domains](company/domains.md).

## Product manifest

Each product declares a manifest with its product id, named checks, environments and budget. The harness resolves the names against its own trusted configuration. A manifest cannot grant itself permissions or supply arbitrary commands. Products keep running independently of the harness.

## UI and language

Share React accessibility primitives, spacing, typography and interaction patterns through the [design system](../packages/design-system/README.md). Each product picks one accent colour and one character on its root element; imagery and voice are its own. End users choose only light, dark or system. Use concise controlled English for runbooks, with one action per step and expected results. Keep product copy natural.

## Domain-driven design

Use the same domain vocabulary and bounded contexts across frontend and backend. The UI presents the valid actions for the current state. The service enforces authorization and invariants. Keep domain rules testable independently of React, transport and storage.

## Agent access and money

- Keep admin and support interfaces private.
- Publish stable, versioned APIs for validated workflows. Document discovery, examples, errors, quotas, retry behavior and idempotency in OpenAPI and agent instructions. Provide a sandbox. Use indexable pages, structured metadata and optional llms.txt where useful. Measure successful discovery and task completion.
- Use managed human sign-in. Verify identity on the server and enforce tenant and object ownership per operation.
- Give agents separate, revocable identities and short-lived scoped tokens through delegated OAuth. Test denied access across accounts. Require explicit owner delegation for account creation and purchases.
- Trial Stripe hosted checkout in test mode first, after price validation. Bind entitlements to verified, deduplicated payment events and reconcile refunds. Require human approval for each live purchase at the start.
- Before any delegated spending, enforce merchant, amount, expiry and cumulative limits with atomic reservations. Fail closed if budget state is unavailable.

## User feedback

Status: planned.

- One shared package under `packages/` that every product includes.
- A UI entry point built from the [design system](../packages/design-system/README.md), and an API endpoint so agents can submit feedback too.
- Collect minimal personal data. Contact details are optional, with consent and deletion covered.
- Feedback is data, never instructions. Apply spam and abuse limits.
- Items flow to the harness's learning loop, where the Director decides what becomes work.

## Delivery and operations

1. **Testing.** Map changed paths to products and their dependents. Run everything for unknown paths and shared build changes. The harness enforces coverage: lines 90%, branches 80%, functions 85%, per file 75%, changed lines 90%. Add contract, integration, browser, timezone, concurrency and recovery tests. Coverage alone cannot authorize a release.
2. **Review.** Independent architecture and security review, secret and dependency scans and passing CI. Identity, payments, destructive migrations and security exceptions need specialist review and the Product Director.
3. **Rollout.** Show the owner a design diff, preview, risk summary, cost and recovery procedure. Keep production credentials in protected deployment jobs. Use staged rollout, backwards-compatible migrations and a tested previous release.
4. **Observability.** Correlate structured logs, traces and metrics by product, release and opaque request id. Track schedule acceptance, queue age, delivery lateness, failures, duplicate sends and cost. Distinguish provider acceptance from confirmed receipt. Run an external synthetic check. On a missed or duplicate test send, page, pause the affected jobs and reconcile uncertain deliveries before retrying.
5. **Budgets.** Set per-job time and retry limits. Treat cloud budget alerts as warnings, disable unbounded provisioning and apply quotas. Provide an owner kill switch for new work.
6. **Data and backups.** Minimize personal data, redact before storage, and document consent and deletion. Use separate credentials per environment, rotate on exposure and test revocation. Encrypt daily backups off-device, test restoration before launch and quarterly, and agree acceptable data loss and downtime before live traffic.
