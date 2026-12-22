# Platform backlog

The [Forward Loop backlog](https://github.com/OneBitForward/forward-loop/blob/main/docs/implementation-backlog.md) tracks harness implementation, including local models, Director messaging, the software factory and outcome reviews.

## Prerequisites for Reminders

```mermaid
flowchart TD
    H[Harness demo] --> V[Director accepts pilot]
    U[Shared design system] --> D[Dashboard exercises components and themes]
    V --> R[Build Reminders from scratch]
    D --> R
    A[Director approves product spec] --> R
    R --> T[Delivery checks and staging recovery]
    T --> L[First measured product improvement]
```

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

## Shared platform work

| Deliverable | Acceptance check |
| --- | --- |
| Design system | Use shared tokens, accessible controls and product themes in the review dashboard. |
| Reminders specification | Agree on domain language, workflows, API, delivery guarantees, accessibility and tests. |
| CI and releases | Check changed packages and their dependents. Verify independent rollback before moving a live service. |
| Editorial workflow | Check sources and rights, require publication approval and measure returning readers. Track editing time before investing in automation. |
| Billing | Validate a paid offer and demonstrate test checkout before live adoption. |
