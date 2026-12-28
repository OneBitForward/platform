# Reminders

Status: specification not written yet.

Reminders is the first product. It is rebuilt from scratch, with no migration and no existing users.

The specification must cover, and the Product Director must approve it before any build:

- Audience, hypothesis, non-goals, time and spending limits, success measure, stop rule and review date.
- Domain language and bounded contexts.
- Human and agent workflows. Agents start with create, inspect and cancel.
- API behavior, including idempotency, so that retrying a request delivers one reminder.
- Delivery guarantees, and how acceptance by a provider differs from confirmed receipt.
- Accessibility and the tests that prove it.
- Data handling, retention, backups and recovery.
- Hosting, staging and production layout, monthly budget and rollback steps.
- The trial: testers, thresholds and what data may be collected. See the [proposed trial](../portfolio.md#proposed-reminders-trial).
