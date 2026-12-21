# Forward Loop delivery backlog

**Start with one working reminder.** Use the existing app, styles and repository. Schedule it against a test delivery sink, inspect the result and retry the request. This gives the product director a flow to evaluate and gives the harness its first useful test case. If only one task fits today, pick this one. GitHub access can be fixed alongside it.

## Dependency graph

An arrow means the downstream milestone needs the upstream result. Unconnected starting points can proceed independently. Priorities reflect the proposed investment order.

```mermaid
flowchart TD
    R[Reminders scheduling slice] --> O[Delivery telemetry and staging recovery]
    O --> T[Manually operated Reminders trial]
    R --> A[Agent API sandbox test]
    H[Local evidence store] --> D[Review dashboard and approved task export]
    D --> W[Worker opens a reviewed PR]
    G[GitHub branch push and PR access] --> W
    R --> W
    D --> L[Measure a shipped improvement]
    T --> L
    L --> E[Evaluate a harness change]
```

A human can implement an approved task and record the release by hand. That makes outcome measurement possible even before the PR worker exists. An agent-facing trial additionally needs the API sandbox test. Publishing changes through GitHub requires repository access for either path.

## Products

| Priority | Deliverable | What it needs | Done when |
| --- | --- | --- | --- |
| Now | Reminders scheduling slice | Existing repo, local test account and delivery sink | One scheduled reminder reaches the sink once, including after a retried request. |
| Next | Reminders private trial | Working slice, delivery telemetry, staging recovery, recruited testers and director approval | Report unaided completion, repeat use and delivery failures against the trial criteria in the plan. |
| Next | Reminders agent workflow | Working scheduling contract, scoped sandbox identity | An agent can create, inspect and cancel, and recover from a timeout without duplicating a reminder. |
| Maintain now, expansion queued | Pocketcap | Check active users, hosting and the existing keep-pocketcap-alive utility | Document one repeat workflow and maintenance owner before choosing a feature. |
| Queued | Dividendswork publishing experiment | One sourced article, existing distribution and editorial approval | Publish a post and excerpt, then count returning readers. |
| Queued | Quick meals for busy families | Recruit families and prepare one week of meals | Record which meals families repeat before funding the book, blog or social series. |
| Conditional | Social media automator as a product | Internal draft queue used repeatedly, measurable time savings and prospective external users | A pilot customer completes a draft-to-review cycle. |

## Internal tools and shared capabilities

| Priority | Deliverable | What it needs | Done when |
| --- | --- | --- | --- |
| Now | GitHub workstation and PR path | Homebrew Git and gh, network, repository write access | Push a feature branch and open the planning PR. |
| Now | Harness evidence store in its own repo | Local SQLite service and three synthetic Reminders signals | Restart and reimport without duplicates. Product credentials are unnecessary. |
| Next | Proposal inbox and decision dashboard | Evidence store and proposal template | Approve, decline and refine work with traceable evidence and a single export per approved revision. |
| Next | Reminders delivery and release checks | Working scheduling slice | Trace a send, detect a missed send and rehearse rollback. Run checks in CI when GitHub is reachable. |
| Then | Restricted PR worker | Approved export, working GitHub path and product checks | Restart during a job and reconcile to one PR with test results. |
| Then | Outcome tracking and harness evaluation | One shipped proposal, baseline and follow-up data | Record a verdict and compare a proposed harness change on saved cases. |
| On demonstrated reuse | Shared design system | Two interfaces with recurring patterns, such as Reminders and the dashboard | Extract accessible controls and tokens, consume them from both and preserve distinct themes. Start each interface with local components. |
| On second product | Shared CI templates and monorepo migration | Inventory of deploys, access and dependencies for both products | Verify affected checks, independent deploys and rollback in a trial migration. |
| On editorial demand | Internal social draft queue | Repeated manual publication in either editorial project | Measure editing time and rejection rate across approved drafts. |
| Conditional | Billing, WhatsApp digest and local model adapter | Validated paid offer, recurring mobile review need, or measured triage burden, respectively | Demonstrate test checkout, an authenticated review link, or improved triage on saved examples before adoption. |

The director selects one product experiment at a time. Maintenance incidents can preempt it. The next investment decision comes after observing scheduling and delivery and reviewing one evidence-backed proposal.
