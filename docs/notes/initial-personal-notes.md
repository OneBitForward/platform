# Fun work

Goal

- build a very efficient system through which I can act as a technical product manager to build new products and launch and maintain them

Product phases

- **Ideation & Problem Framing:** Define the concrete job-to-be-done and problem to solve, target user or AI agent persona, and explicit non-goals.
- **Market Research & Competitive Analysis:** Check existing alternatives, distribution channels, pricing models, and where incumbents are slow or closed to agents.
- **Rapid Prototyping:** Build the smallest working slice (UI + core domain logic + API stub) in a throwaway or early branch to test real interaction.
- **Validation (Demand & Agent Fit):** Test whether real users or agents actually engage, complete core flows, or show willingness to pay—*before* heavy hardening or full monetization build-out.
- **Monetization & Agent-Access Design:** Decide the value capture model early enough to shape data models and APIs (subscriptions, usage metering, affiliate/ad/book funnel, or agent-callable paid endpoints), even if billing is toggled on later.
- **Production Implementation:** Harden architecture (DDD boundaries, auth, Stripe/billing, observability, ≥90% unit test coverage, integration and E2E tests, security gates).
- **Launching:** Roll out with SEO/AEO/GEO metadata, `/llms.txt`, OpenAPI specs, analytics, and rollback readiness.
- **Operating & Maintaining:** Run automated CI/CD, Dependabot, security scans, periodic digests, and incident/feedback loops so products stay healthy with minimal manual babysitting.

projects
these are some o the ideas that i have now, some of them have some implementation in their own repos, but the end goal is to move them all in a single repo, under the platform repo

- reminders app
- pocketcap
- Social media automator -> app to facilitate the social media marketing and posting
- Dividendswork
    - Blog
    - Social media
- Healthy and quick food for busy families
    - Book -  research
    - Blog
    - Social media
- api & coding agent instructions
    - for each app we need instructions for agents to be able to discover and use the app
    where it makes sense, we need to have top notch APIs so the apps can be used and consumed via api only. I want the coding agents to use these products as tools for them to run quickly, more deterministic, more secure (e.g. the reminders app should allow coding agents to create an account, buy a plan and setup reminders so the agent or the person for which the agent is working can rely on a deterministic system)

AI software development Harness

- **hybrid setup**. Keep local models for background summarization, fast local triage, and privacy-sensitive drafts, while reserving frontier models for high-leverage implementation and deep reviews
    - the goal is for human to review the architecture, not the code
- Claude/codex/antigravity/cursor/copilot???
    - Terminal sessions
    - Efficient browser interaction for testing the work and work autonomously
    - git worktrees
- Local specialized models ???
    - Context7
    - Model that summarizes once in a while and sends an update on WhatsApp
    - Gate keepers
        - Architecture agent
        - Security agent
            - security is big deal, we need to treat it extremly seriously
- WhatsApp chat for each project
    - one chat per project
    - agents escalate on whatsapp whenever my input is needed
- Configure output styles for engineering aerospace language standard → https://8west.ie/insights/make-claude-talk-aircraft-manual-language-asd-ste100
- All products need to be agent friendly
    - SEO, AEO, GEO, etc
    - agents should be able to use efficiently and independently every product, even when payment is required
    - there should be APIs
- System architecture
    - Frontend - React
        - we need a design system that is used accross the board, so we have a visual identity. But at the same time, allows each product to have its own "fire"
    - Backend APIs - Go/python/???
    - Private and public apis?
    - Authorization and authentication???
    - Payment system — Stripe?
    - Domain driven design?
    - Github
        - CI/CD -> must be very efficient, should be able to run the test only for the affected 
        - Auto code review, pr watch, address comments, automatic merges
        - human review — only review at the end, and review the architecture, not the code
        - Dependabot and security updates - should be delivered automatically
    - Heavy testing: unit tests ≥90% coverage, integration tests, e2e tests, other types of tests?
    - Hosting? AWS, GCP, vercel, Cloudflare, Spaceship (existing for dividendswork.com), etc?

## What Else Might Be Missing From Your Plan

1. **Product Kill / Pivot Criteria:** Without an explicit stop rule (e.g., timebox + concrete validation signal), an autonomous harness can keep polishing a product nobody wants.
2. **Observability, Telemetry & Cost Guardrails:** You have heavy testing and WhatsApp summaries, but you also need error tracking, structured logs, uptime alerts, and **hard spend caps** on LLMs, hosting, and agentic payment flows (so a runaway loop or bot doesn't burn your budget).
3. **Data Retention, Backups & Compliance:** Especially if you handle user accounts, payments, or content—automated DB backups, restore testing, secret rotation, and privacy/consent basics belong alongside security.
4. **Human-in-the-Loop Approval Gates:** Decide *exact* irreversible actions that require your explicit sign-off (production deploys, schema migrations, external/social publishing, billing changes, security exceptions) versus what agents can do autonomously.
5. **Cross-Project Shared Standards & Release Cadence:** A shared starter template, common lint/test/security baselines, and a weekly TPM review rhythm keep four projects from diverging into four incompatible snowflakes.