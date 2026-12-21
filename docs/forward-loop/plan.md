# Forward Loop

**OneBit Forward’s product operating system · Proposed plan for review**

**Roles.** The **Product Director** is the human owner who decides which problems deserve investment, accepts risk, approves proposals and judges outcomes. **Forward Loop** is the harness that records evidence, presents proposals and tracks decisions through delivery and follow-up. The **coding agent** implements an approved task within its scope. The Product Director retains merge and release authority during the pilot.

Forward Loop takes its name from OneBit Forward and from the decision that follows delivery. The Product Director reviews whether a shipped change helped and whether another iteration is worthwhile.

## What the Product Director gets

A decision about a specific change, a task ready for the coding agent if approved, and a record of what happened afterward. For example, two reports about an ambiguous reminder time might justify changing the time picker. The Director can narrow the work to displaying the two possible times. The approved task identifies the exact behavior to test. After a real release, Forward Loop links the decision to observed results so the Director can keep, revise or revert the change. The pilot demonstrates this with a labeled replay.

Harness implementation starts in its own [private repository](https://github.com/OneBitForward/forward-loop). The [pilot walkthrough](https://github.com/OneBitForward/forward-loop/pull/1) follows one decision from report to outcome.

## First proof

Build Forward Loop first. The first pilot tests whether the Product Director can trace a proposal back to evidence, refine its scope and see exactly what work was authorized. A local fixture supplies two synthetic reports and a failed check about an ambiguous time during a clock change. Reminders supplies the vocabulary for this example. The fixture runs without an app, a delivery service, a GitHub worker or production credentials.

The harness passes when it can import the same evidence twice, restart, show one proposal linked to all three sources, and record a human decision against a specific revision. Refinement invalidates the previous revision. Repeating approval produces one task export. A simulated outcome links back to the decision and is visibly labeled as simulated.

The same pilot must show how the harness communicates with the Director. A local model drafts a cited project digest. A decision that blocks work triggers a specific question. A simulated WhatsApp reply is routed to its project, and the authenticated decision resumes the approved task once. A live phone round trip follows after sender setup. The [harness milestone and implementation inventory](https://github.com/OneBitForward/forward-loop/pull/1) lists dependencies and acceptance checks.

## How a bet progresses

Keep one active experiment alongside maintenance. Record an owner, audience, hypothesis, non-goals, time and spend limits, success measure, guardrail and review date before starting. The Product Director owns each investment decision.

| Stage | Work and evidence | Decision |
| --- | --- | --- |
| Discover | Collect concrete failures, interview potential users, compare current workarounds, alternatives, pricing and distribution. Include agent callers where relevant. | Pick a problem with reachable users or park it. |
| Prototype | Build one disposable path. Test the human interaction and API contract. Ask who pays and what they would pay for. | Recruit a trial or change the premise. |
| Validate | Observe unaided completion, repeat use and willingness to pay separately. Compare against the agreed threshold. | Invest, change one assumption and retry, or stop. |
| Build | Approve a short design covering boundaries, data, abuse cases, cost and rollback. Factory returns a preview, tests and review findings. | Accept the design and remaining risk or request changes. |
| Release | Verify restore and rollback in staging. Prepare support, docs, discovery and alerts. Roll out to a small cohort first. | Expand only while guardrails hold. |
| Operate | Track reliability, adoption, support burden and cost per successful outcome. Triage incidents immediately. | Maintain, improve or withdraw. |
| Retire | Notify users with approval, offer export, wind down billing and jobs, apply retention rules and verify spend stops. | Archive evidence and reusable lessons. |

## Implementation order

| Step | Deliverable | Acceptance check |
| --- | --- | --- |
| 1 | Define the evidence, proposal, decision and outcome records. Build a local fixture importer and SQLite store in the forward-loop repository. | Reimport the fixture and restart. Three distinct sources remain. Restore a backup into a clean directory. |
| 2 | Build a review inbox with the first shared design tokens and accessible controls. | The Product Director can inspect sources, compare revisions, approve, decline and refine using the keyboard. |
| 3 | Export approved tasks and attach a synthetic outcome. | A stale decision is rejected, a repeated approval exports one task, and the Product Director can trace the outcome back to the approved revision. |
| 4 | Review the harness pilot. Document the design system used by the dashboard and agree the Reminders specification. | The Product Director accepts the evidence, local-model and communication walkthrough, reviews accessible components and theming, and approves product scope, API behavior, delivery semantics and acceptance tests. |
| 5 | Build Reminders from scratch as the first product. | The new implementation uses the shared design system and satisfies the approved specification. The existing app can inform discovery. |
| 6 | Exercise the harness on a real product change. Add the restricted PR worker when the approved task and product checks are ready. | Trace one proposal to a reviewed PR, release and observed outcome. Verify recovery after a worker interruption. |
| 7 | Decide whether to run a Reminders trial and onboard a second product. | The Product Director approves an audience, baseline, success threshold and stop rule before recruiting testers. |

The [delivery backlog](backlog.md) shows dependencies. The [dashboard specification](review.md) defines how decisions are recorded. The [architecture](architecture.md) and [hosting inventory](../setup/domains-and-hosting.md) cover implementation and deployment.

For the eventual Reminders trial, one proposal is five consenting testers over 14 days, with three completing delivery unaided and two returning to schedule again. The Product Director can revise these thresholds during specification. Duplicate delivery or cross-account access should pause a rollout.

## Portfolio queue

These are candidate experiments, not simultaneous commitments.

| Candidate | Next question |
| --- | --- |
| Pocketcap | Which existing workflow brings users back? Inspect current usage and maintenance obligations before adding features. |
| Dividendswork | Can one researched blog post and an approved social excerpt attract returning readers? Keep the current domain and hosting during discovery. |
| Healthy, quick food for busy families | Test one week of meals with families. Use repeat cooking and feedback to decide whether to invest in the blog, book research and social series. |
| Social media automator | Start as an internal draft queue for the two publishing projects. Measure editing time saved and rejected drafts before making it a product. |

For content, replace the PR preview with an editorial preview, source checks and rights review. Track publication and reader outcomes. Approval to draft never grants permission to publish.

## Product Director’s operating rhythm

- **Daily** — See incidents, budget exceptions and decisions awaiting the Product Director. Silence routine successes.
- **Weekly** — Review overdue outcomes first, then choose the next experiment. Track time spent reviewing, rejected suggestions, cost per useful change and reliability alongside user outcomes.
- **Monthly** — Revisit spend, access, recovery drills and products to retire. Remove automation that costs more attention than it saves.

Before live use, decide the first audience, monthly ceiling and data allowed off this Mac. Until then use synthetic local inputs, zero paid automation and manual release approval. Revisit these defaults after the first demo.
