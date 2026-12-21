# Domains and hosting

Inventory checked on 2026-12-21. The Product Director supplied the purchase and hosting history. The .com registry confirms the registrars, delegated nameservers and the Dividendswork expiry.

| Domain | Registration and DNS | Hosting and next decision |
| --- | --- | --- |
| onebitforward.com | Registered with Cloudflare and delegated to Cloudflare nameservers. | Web hosting is unconfirmed. Identify any current site, email records and deployment owner before choosing where to publish the company site. |
| dividendswork.com | Registered with Spaceship about two years ago and delegated to Spaceship nameservers. Expires **2027-01-07 at 10:13 UTC**. | The Product Director reports that hosting is also at Spaceship. Confirm the hosting plan, its separate billing date, domain auto-renew status and payment method in the account before expiry. |

Registry records for [onebitforward.com](https://rdap.verisign.com/com/v1/domain/onebitforward.com) and [dividendswork.com](https://rdap.verisign.com/com/v1/domain/dividendswork.com).

## Deployment decision

The harness pilot runs locally on the Mac and needs no public domain. Before the first public deployment, inventory the live site, DNS and mail dependencies, recurring cost, backup/export options and recovery procedure. For an editorial site, compare the existing Spaceship plan with a static host on build previews, publishing, redirects, rollback and total cost. For a product with scheduled jobs, also test durable storage, execution while the Mac sleeps, observability and recovery after missed work.

Record the selected provider, account owner, staging and production layout, monthly budget and rollback steps in the product specification. The Product Director decides renewals, DNS changes and migrations separately.
