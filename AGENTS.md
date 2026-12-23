# Working in OneBit Forward’s platform repository

Start with the [Forward Loop plan](docs/forward-loop/plan.md) for product direction and the [backlog](docs/forward-loop/backlog.md) for priorities and acceptance checks. The [architecture decisions](docs/forward-loop/architecture.md) describe the proposed setup. The [initial personal notes](docs/notes/initial-personal-notes.md) record earlier ideas.

The first milestone is the harness, using synthetic evidence in the separate [forward-loop repository](https://github.com/OneBitForward/forward-loop). This monorepo owns product code and the shared design system. Build Reminders from scratch after the Product Director accepts the harness pilot, the shared design system is in place and the product specification is approved. The Product Director is the human decision-maker. Use explicit roles in plans and agent instructions. Codex is the single active coding agent for now.

Preserve the two source documents under `docs/notes/` verbatim. Record new decisions in the living plan and architecture documents.

When moving a document, update its entry in the [README](README.md) and check relative links from both the moved document and the files that reference it. Use a feature branch for changes and a pull request against `main`. The Product Director handles merge and release decisions during the pilot.

## Browser development

Use [Chrome for Developers Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance) when changing HTML, CSS or browser behavior. Search for the relevant use case and retrieve the guide before choosing the implementation.

This project's browser target is Baseline 2024. Use progressive enhancement for newer capabilities and verify that the underlying controls still work. Check keyboard navigation, narrow layouts and both color modes in Chrome for affected screens.
