# Forward Loop

Forward Loop is OneBit Forward’s product development and operations system. It helps the Product Director discover opportunities, build products through an integrated AI-powered software factory, launch and maintain them, and continuously improve both the products and the system itself.

The human **Product Director** chooses what to fund, approves scope and risk, and decides whether to merge, release or retire a product. The **software factory** uses one coding agent, currently Codex, to implement approved work, test it and submit a PR for review.

## Build order

1. **Prove the harness.** Use synthetic reports to demonstrate a local summary, a simulated chat question, a human decision, one approved task and a traceable result. Start with local data and zero paid automation. Prioritize a free Telegram digest and read-only status replies on the Mac. See the [pilot and implementation backlog](https://github.com/OneBitForward/forward-loop/blob/main/docs/implementation-backlog.md).
2. **Prepare the first product.** Exercise the shared design system in the dashboard. Agree on the Reminders specification, including human and agent workflows, API behavior, delivery guarantees and acceptance tests.
3. **Build Reminders from scratch** once the Director accepts the pilot, the design system is ready and the spec is approved. Verify that retrying a request delivers one reminder.
4. **Measure a real change.** Trace an approved fix through the factory, release and follow-up. Use the result to improve the product. Review changes to the harness separately.

## How to decide whether to keep investing

Run one experiment at a time alongside maintenance. Define the audience, hypothesis, non-goals, time and spending limits, success measure, stop rule and review date before starting.

| Stage | Director’s decision |
| --- | --- |
| Discover | Do observed problems, alternatives, pricing and distribution justify a prototype? |
| Validate | Can people or agents complete the workflow unaided? Do they return or show willingness to pay? |
| Build | Does the design cover data, abuse cases, cost and recovery? Do the preview and test results meet the specification? |
| Release | Have restore and rollback been tested? Choose a small first cohort and conditions for wider rollout. |
| Operate | Compare reliability, adoption, support effort and cost per successful outcome. Keep, revise or retire. |
| Retire | Approve user notices, exports and shutdown. Verify billing and jobs have stopped. Archive the evidence. |

**Proposed Reminders trial.** Recruit five consenting testers for 14 days. Look for three successful unaided deliveries and two repeat users. Pause on duplicate delivery or cross-account access. Agree on thresholds, monthly spend and what data can leave the Mac before launch.

## Review schedule

- **Daily** — Address incidents, budget exceptions and blocked decisions.
- **Weekly** — Review overdue outcomes, rejected proposals, review effort and cost per useful change.
- **Monthly** — Review access, spending, recovery drills and candidates for retirement.

[Product backlog](backlog.md) · [Review dashboard](review.md) · [Architecture](architecture.md) · [Hosting inventory](../setup/domains-and-hosting.md)
