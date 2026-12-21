# Forward Loop

**OneBit Forward’s product operating system · Proposed plan for review**

**Agreed operating model.** You are the product director and investment decision-maker. Forward Loop progressively takes responsibility for execution, monitoring, maintenance and identifying opportunities. You decide which problems deserve investment, what risk to accept and whether the results justify another iteration. Forward Loop keeps the evidence, decisions and outcomes connected across products. The software factory takes approved work to a tested release candidate. Its job ends before we know whether the change helped.

The name borrows *Forward* from the company. *Loop* makes the last step explicit. Every shipped change comes back for a decision, even if the answer is to retire it.

## First proof

Start with **Reminders** in its current repository. It already has a TypeScript backend, a frontend and an explicit testing backlog. It exercises both human and agent workflows. Avoid making a repository move, a new model or billing a prerequisite.

Can a person or authorized agent schedule one reminder, verify the intended time and receive it once? Can you see where that failed, authorize a fix and tell if it worked?

For the first demo, simulate a daylight-saving transition. Two reports and a failed browser test point to an ambiguous local time. The dashboard should show one proposal with three sources. Refine “rewrite scheduling” to “show the resolved time and require a choice for ambiguous times.” Approve it. A worker opens one PR with a regression test. Replay the case against a test delivery sink. Show the result alongside the original evidence. Label all simulated results. A passing replay proves the workflow, not demand.

## How a bet progresses

Keep one active experiment alongside maintenance. Record an owner, audience, hypothesis, non-goals, time and spend limits, success measure, guardrail and review date before starting. You own each investment decision.

| Stage | Work and evidence | Decision |
| --- | --- | --- |
| Discover | Collect concrete failures, interview potential users, compare current workarounds, alternatives, pricing and distribution. Include agent callers where relevant. | Pick a problem with reachable users or park it. |
| Prototype | Build one disposable path. Test the human interaction and API contract. Ask who pays and what they would pay for. | Recruit a trial or change the premise. |
| Validate | Observe unaided completion, repeat use and willingness to pay separately. Compare against the agreed threshold. | Invest, change one assumption and retry, or stop. |
| Build | Approve a short design covering boundaries, data, abuse cases, cost and rollback. Factory returns a preview, tests and review findings. | Accept the design and remaining risk or request changes. |
| Release | Verify restore and rollback in staging. Prepare support, docs, discovery and alerts. Roll out to a small cohort first. | Expand only while guardrails hold. |
| Operate | Track reliability, adoption, support burden and cost per successful outcome. Triage incidents immediately. | Maintain, improve or withdraw. |
| Retire | Notify users with approval, offer export, wind down billing and jobs, apply retention rules and verify spend stops. | Archive evidence and reusable lessons. |

**Proposed Reminders trial** — Give five consenting testers 14 days. Continue if at least three schedule and receive a reminder unaided and two return to schedule another. Interview failures before a single retry. Park after a second miss. Insufficient recruitment means distribution is untested. Evaluate an agent separately with a sandbox account and replayed requests. Pause rollout on duplicate delivery or cross-account access. These small counts guide the next experiment only.

## Implementation order

Steps 1–3 form the first harness milestone. Reminders development, test delivery and instrumentation can start independently. A manually reviewed trial can precede worker automation. Use the [prioritized backlog and dependency graph](backlog.md) to choose work. The table gives acceptance checks for each increment.

| Step | Deliverable | Acceptance check |
| --- | --- | --- |
| 1 | Create a separate private `forward-loop` repository when authorized. Add a local service, SQLite migrations, a Reminders registry entry and synthetic fixtures. | Import the same batch twice, restart and see three unique sources. Restore a backup into a clean directory. |
| 2 | Build a private inbox and detail view. Add manual entry, JSON import, deterministic grouping and a proposal template. | Trace the sample proposal to all three sources. Split a false match and merge it again. |
| 3 | Add versioned review, audit history and an approved task export. | Demonstrate decline, refinement, stale approval rejection and double-click safety. Export exactly one task without any GitHub credentials. |
| 4 | Add a restricted worker for Reminders, a test sink, affected CI and PR reporting. | Stop the worker after PR creation. Restart and reconcile to one PR. Show browser evidence, failed checks and the stop button. |
| 5 | Instrument scheduling and delivery. Rehearse a failed staging release and recovery. | Link a release to its proposal, detect a missed send, roll back and verify pending jobs survive without duplicate sends. |
| 6 | Run the approved trial and outcome review. | Report counts, cost and limitations. Record a keep, revise or revert decision. Test one harness improvement against saved cases. |
| 7 | Onboard a second product and test the monorepo migration on a branch. | Reuse the review flow without custom code. Show independent deployment, scoped access and rollback before moving any live service. |

See [dashboard and feedback rules](review.md) and [implementation choices](architecture.md).

## Portfolio queue

These are candidate experiments, not simultaneous commitments.

| Candidate | Next question |
| --- | --- |
| Pocketcap | Which existing workflow brings users back? Inspect current usage and maintenance obligations before adding features. |
| Dividendswork | Can one researched blog post and an approved social excerpt attract returning readers? Keep the current domain and hosting during discovery. |
| Healthy, quick food for busy families | Test one week of meals with families. Use repeat cooking and feedback to decide whether to invest in the blog, book research and social series. |
| Social media automator | Start as an internal draft queue for the two publishing projects. Measure editing time saved and rejected drafts before making it a product. |

For content, replace the PR preview with an editorial preview, source checks and rights review. Track publication and reader outcomes. Approval to draft never grants permission to publish.

## Your operating rhythm

- **Daily** — See incidents, budget exceptions and decisions waiting on you. Silence routine successes.
- **Weekly** — Review overdue outcomes first, then choose the next experiment. Track time spent reviewing, rejected suggestions, cost per useful change and reliability alongside user outcomes.
- **Monthly** — Revisit spend, access, recovery drills and products to retire. Remove automation that costs more attention than it saves.

Before live use, decide the first audience, monthly ceiling and data allowed off this Mac. Until then use synthetic local inputs, zero paid automation and manual release approval. Revisit these defaults after the first demo.
