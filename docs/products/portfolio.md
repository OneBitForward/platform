# Product portfolio

The Product Director chooses what to fund, approves scope and risk, and decides whether to release or retire a product. Run one experiment at a time alongside maintenance. Before starting, define the audience, hypothesis, non-goals, time and spending limits, success measure, stop rule and review date.

## Products

| Priority | Product | What it needs | Done when |
| --- | --- | --- | --- |
| First | Reminders, rebuilt from scratch (an idea; no specification yet) | An approved specification and the shared design system | One scheduled reminder reaches the sink once, including after a retried request. |
| Next | Reminders private trial | Working slice, delivery telemetry, staging recovery, recruited testers and Director approval | Unaided completion, repeat use and delivery failures are reported against thresholds approved in the specification. |
| Next | Reminders agent workflow | Working scheduling contract and a scoped sandbox identity | An agent can create, inspect and cancel a reminder, and recover from a timeout without duplicating it. |
| Maintain | Pocketcap | Check active users, hosting and the existing keep-alive utility | One repeat workflow and a maintenance owner are documented before a feature is chosen. |
| On hold | Dividendswork publishing experiment | One sourced article, existing distribution and editorial approval | A post and excerpt are published and returning readers are counted. On hold because the domain is lapsing. See [domains](../company/domains.md). |
| Queued | Quick meals for busy families | Recruited families and one week of prepared meals | It is recorded which meals families repeat, before funding the book, blog or social series. |
| Conditional | Social media automator as a product | An internal draft queue used repeatedly, measurable time savings and prospective external users | A pilot customer completes a draft-to-review cycle. |

## How investment decisions are made

| Stage | Director's decision |
| --- | --- |
| Discover | Do observed problems, alternatives, pricing and distribution justify a prototype? |
| Validate | Can people or agents complete the workflow unaided? Do they return or show willingness to pay? |
| Build | Does the design cover data, abuse cases, cost and recovery? Do the preview and test results meet the specification? |
| Release | Have restore and rollback been tested? Choose a small first cohort and conditions for wider rollout. |
| Operate | Compare reliability, adoption, support effort and cost per successful outcome. Keep, revise or retire. |
| Retire | Approve user notices, exports and shutdown. Verify billing and jobs have stopped. Archive the evidence. |

## Proposed Reminders trial

Recruit five consenting testers for 14 days. Look for three successful unaided deliveries and two repeat users. Pause on duplicate delivery or cross-account access. Agree on thresholds, monthly spend and what data may be collected before launch.

## Review schedule

- **Daily**: address incidents, budget exceptions and blocked decisions.
- **Weekly**: review overdue outcomes, rejected proposals, review effort and cost per useful change.
- **Monthly**: review access, spending, recovery drills and candidates for retirement.

## Shared work

| Deliverable | Acceptance check |
| --- | --- |
| **User feedback module**: a reusable module every product includes so its users (people and agents) can send feedback from inside the product. | One product embeds it with a few lines. A submitted item is stored with product, release, screen or API route and an optional contact. It reaches the Studio's feedback loop as untrusted text (never treated as instructions), with spam and abuse limits, consent and deletion covered. An agent can submit feedback through the product API. |
| Design system | Shared tokens, accessible controls and product themes are used by the Studio dashboard and the products. |
| Reminders specification | Domain language, workflows, API, delivery guarantees, accessibility and tests are agreed. |
| CI and releases | Changed packages and their dependents are checked. Independent rollback is verified before a live service moves. |
| Editorial workflow | Sources and rights are checked, publication needs approval and returning readers are measured. Editing time is tracked before investing in automation. |
| Billing | A paid offer is validated and test checkout is demonstrated before live adoption. |
