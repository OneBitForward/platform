# Forward Loop review dashboard

The [plan](plan.md) starts with one human Product Director on the Mac. The dashboard belongs to the harness in the platform monorepo. Products can submit evidence and continue running when the Mac is asleep.

## Product Director’s dashboard

Open on **Needs my decision**. Keep urgent incidents visible above the queue and route them directly to the on-call owner. Filter by product, source, risk, age and target (product or harness). Other views show active work, outcomes due and decision history.

Example detail view using local fixtures for the harness pilot

    Reminders / Scheduling                              Revision 2
    Show both possible times when clocks move back
    2 reports · 1 failed test · affected user count unknown
    Evidence    R17   R22   T08      [Inspect redacted excerpts]
    Hypothesis  People cannot tell which occurrence will be used.
    Alternative Display an offset only. Lower effort, less clarity.
    Scope       Time picker and confirmation. No scheduler migration.
    Estimate    1 work session · $0 paid calls · medium risk
    Verify      Both choices map to the expected UTC instant.
    Guardrail   No duplicate sends. Roll back via feature flag.
    Follow-up   Compare ambiguous-time completion after 14 days.
    [Approve task]    [Refine]    [Decline]

Keep observation, inference and missing evidence distinct. Show the previous revision beside a refinement. Show the exact permissions, budget, repository and acceptance criteria before approval.

## From signal to decision

1. Accept manual notes and fixture files first. Later add authenticated feedback, support, CI, incident and usage adapters. Store product, source, external ID, timestamp, release, redacted excerpt and restricted reference. Enforce uniqueness per product, source and external ID. Quarantine invalid input. Never treat submitted text as instructions.
2. Group by product, workflow and failure signature. Keep source links and distinguish repeated events from distinct reporters. Allow manual split and merge. A reproducible failure or two independent reports can trigger a draft. Keep weaker signals searchable. Escalate critical incidents immediately.
3. Generate the card from a template first. An optional model may summarize cited evidence and suggest alternatives. Reject invented source IDs and require missing fields before approval. Sort by severity, reach, strength of evidence and effort. Show the reasons.
4. Save immutable proposal revisions. **Refine** creates a new draft and requires fresh approval. **Decline** records why and suppresses repeats until material evidence changes. **Approve** authorizes only the displayed task. New scope invalidates pending work and stops active work at its next safe checkpoint.
5. In one transaction check owner, current revision and pending status, append the decision and enqueue a unique task keyed by proposal and revision. Reject stale writes. Workers lease jobs, recheck authorization before side effects and reconcile by task ID before retrying. Surface ambiguous failures for manual review.
6. Link task, PR, release and measurement window. Keep failed, cancelled and blocked runs visible. Show baseline and follow-up numerators and denominators for comparable cohorts, cost and guardrail breaches. Missing telemetry is unknown. If volume is too low, request a decision to extend or close as inconclusive. Record the owner's verdict.

## Learning without granting new authority

Maintain two queues. A confusing time picker belongs to Reminders. Repeatedly missing timezone tests belongs to the harness. A product decision cannot authorize a harness change.

For a harness proposal, save the failed case as a redacted fixture. Replay old and proposed behavior on that case and held-out examples. Compare missed failures, false alarms, runtime and cost. Require owner review of the diff and results, version the rule, trial it on one product and keep the previous version available for rollback. Never let a worker change its own permissions, evaluator or approval record.

Test the review service with duplicate submissions, concurrent decisions, hostile feedback, a revoked task, a crashed worker and a missing outcome. Verify each transition leaves an actor, time, reason and revision in the audit history.
