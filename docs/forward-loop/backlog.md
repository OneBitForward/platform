# Forward Loop delivery backlog

The first task is to define the three synthetic evidence records and the expected decision history, then implement the local import and replay check. The first milestone demonstrates evidence review, local inference and a simulated two-way project conversation. Track harness work in the [forward-loop implementation backlog and pilot PR](https://github.com/OneBitForward/forward-loop/pull/1).

## Dependency graph

```mermaid
flowchart TD
    H[Local evidence store and fixtures] --> D[Review dashboard]
    U[Shared design tokens and accessible controls] --> D
    D --> P[Human decision, task export and simulated outcome]
    H --> M[Local digest and fallback]
    D --> C[Simulated WhatsApp escalation and reply]
    M --> V
    C --> V
    P --> V[Product Director accepts harness pilot]
    D --> S[Design system exercised in dashboard]
    V --> R[Build Reminders from scratch]
    S --> R
    A[Product Director approves Reminders spec] --> R
    R --> T[Delivery checks and staging recovery]
    T --> L[First measured product improvement]
    P --> L
```

The Product Director can approve the product specification after reviewing scope, contracts and acceptance tests. Reminders implementation starts once all three prerequisites in the graph are met.

## Products

| Priority | Deliverable | What it needs | Done when |
| --- | --- | --- | --- |
| After foundations | New Reminders scheduling slice | Accepted harness pilot, shared design system and approved Reminders spec | One scheduled reminder reaches the sink once, including after a retried request. |
| Next | Reminders private trial | Working slice, delivery telemetry, staging recovery, recruited testers and director approval | Report unaided completion, repeat use and delivery failures against thresholds approved in the product spec. |
| Next | Reminders agent workflow | Working scheduling contract, scoped sandbox identity | An agent can create, inspect and cancel, and recover from a timeout without duplicating a reminder. |
| Maintain now, expansion queued | Pocketcap | Check active users, hosting and the existing keep-pocketcap-alive utility | Document one repeat workflow and maintenance owner before choosing a feature. |
| Queued | Dividendswork publishing experiment | One sourced article, existing distribution and editorial approval | Publish a post and excerpt, then count returning readers. |
| Queued | Quick meals for busy families | Recruit families and prepare one week of meals | Record which meals families repeat before funding the book, blog or social series. |
| Conditional | Social media automator as a product | Internal draft queue used repeatedly, measurable time savings and prospective external users | A pilot customer completes a draft-to-review cycle. |

## Internal tools and shared capabilities

| Priority | Deliverable | What it needs | Done when |
| --- | --- | --- | --- |
| Available | GitHub workstation and PR path | Git, gh and repository write access | Verified on the planning PR. |
| Now | Harness evidence store in the forward-loop repository | Local SQLite service and three synthetic signals | Restart and reimport without duplicates. |
| Next | Shared design system and proposal inbox | Evidence store, proposal template and brand guidance | Implement tokens, accessible controls and theming. Exercise them in the harness dashboard before product implementation. |
| Next | Decision export and outcome review | Reviewable proposal and versioned decisions | Approve, decline and refine, export once per approved revision and replay a simulated outcome. |
| Before product implementation | Reminders specification | Product Director review | Agree the human and agent workflows, domain language, API, delivery semantics, accessibility and acceptance tests. |
| After first product slice | Restricted PR worker and release checks | Approved export, GitHub access and product tests | Reconcile to one PR after restart, rehearse rollback and measure an outcome. |
| As projects join | Affected CI and independent releases | Package dependency graph and deployment inventory | Run checks for changed packages and dependents. Verify independent rollback before moving a live service. |
| On editorial demand | Internal social draft queue | Repeated manual publication in either editorial project | Measure editing time and rejection rate across approved drafts. |
| Harness pilot | Local model for triage or summaries | Representative redacted examples and an accepted baseline | Show fewer cloud tokens at the required quality, security and efficiency. Fall back on uncertain cases. |
| Harness pilot | Project digests and two-way WhatsApp escalation | Decision state, notification rules and simulated transport | Route a blocker and reply to the correct project, link the authenticated decision and recover after delivery failure. |
| Live integration | WhatsApp sender and receiver | Simulated workflow passed, Director chooses sender and recipient, authenticated mobile access | Verify a message, reply and delivery receipt on the Director’s phone. |
| Conditional | Billing | Validated paid offer | Demonstrate test checkout before adoption. |

The Product Director selects one product experiment at a time. Maintenance incidents can preempt it. The next investment decision is whether the harness demonstration meets the first milestone.
