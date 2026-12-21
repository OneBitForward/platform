> Historical exploration only. Follow the [architecture decisions](../forward-loop/architecture.md) for the proposed setup. Hardware estimates and tool assumptions below are unverified.

# Hybrid AI Agent Development Architecture (Mac Studio 64GB RAM)

This document defines the architecture established for your terminal-first development environment on a **Mac Studio (64GB Unified Memory)**, featuring secure remote access from your **MacBook Pro** and remote interaction/notifications via **WhatsApp**.

The goal is to combine the high-level reasoning of cloud agents (**Claude Code** / **Codex**, or **Antigravity** where appropriate) with fast, zero-marginal-cost local execution on **Qwen 32B** via **Ollama**, using **CLI / skills** instead of a heavy MCP server to save tokens and keep system resource usage predictable.

---

## 1. Core Principles

1. **Terminal-First & Clear Control:** Primary development takes place in the terminal, across isolated folders and Git branches/worktrees, allowing multiple agents to operate concurrently without conflicts or unnecessary memory overhead.
2. **Architect / Editor Pattern (Hybrid Cloud + Local):**
   - **Cloud Agent** (Claude Code or Codex) handles architectural reasoning, complex design decisions, multi-file debugging, and task orchestration.
   - **Local Model (Qwen 32B via Ollama)** handles repetitive, mechanical, and well-scoped tasks (unit/integration tests, boilerplate, repetitive refactoring, utility scripts, and quick checks).
3. **CLI / Skills Over MCP:** For delegating tasks to the local model, prefer a **CLI** (or a lightweight script invoked via a **skill**) instead of an **MCP**. A CLI does not permanently load tool schemas and definitions into the conversation context, significantly reducing token consumption and keeping behavior simple and easy to debug.
4. **Subscriptions vs. OpenRouter:** Fixed monthly subscriptions (e.g., Claude Pro/Max, ChatGPT Plus/Pro, Google AI Pro/Ultra) are used within their native tools and ecosystems; **OpenRouter** only makes sense if you want pay-as-you-go API access across multiple models under a single API key.

---

## 2. Memory Allocation on Mac Studio (64GB RAM)

With **64 GB of Unified Memory**, the approximate resource breakdown is:

- **macOS + terminal + everyday apps:** ~10–15 GB
- **Local 32B model (e.g., Qwen Coder 32B via Ollama):** ~20–24 GB while actively loaded in memory
- **Remaining free headroom:** ~25–30 GB

**Operational Guidelines:**
- Cloud agents run their inference in the cloud, so they consume minimal local memory (only the terminal process and active context).
- Avoid keeping two large local models loaded in memory simultaneously, or running heavy Docker containers / large local databases at the exact same time as the 32B model.
- Isolate parallel agent work across separate Git branches / worktrees or directories.

---

## 3. Role of Each Tool in the Ecosystem

- **Claude Code:** Powerful CLI agent for architectural reasoning, complex refactoring, and interactive terminal workflows; ideal for orchestrating local skills and CLI wrappers.
- **Codex (OpenAI):** Strong at fast execution, error/test debugging loops, and asynchronous delegation in cloud sandboxes (including parallel tasks) alongside local terminal work.
- **Google Antigravity:** Visual orchestration/IDE environment (not a pure CLI), useful when you want approvable plans, visual multi-agent orchestration, and end-to-end verification in an integrated browser—keeping in mind its higher local resource footprint compared to a pure CLI.
- **OpenCode / Aider (optional):** Open-source, terminal-oriented alternatives if you ever want model-agnostic routing or dedicated scriptable workflows.
- **Ollama + Qwen 32B:** Local execution engine for routine tasks without eating into your cloud subscription rate limits.

---

## 4. Delegation Flow: Cloud Agent -> Skill / CLI -> Ollama (Qwen 32B)

1. **Start Session:** Open a terminal session with your cloud agent inside the target repository.
2. **Identify Repetitive Tasks:** The cloud agent evaluates the task and, whenever it encounters repetitive or mechanical work (e.g., generating unit tests, scaffolding components/endpoints, or repetitive file transformations), triggers the configured **skill**.
3. **Invoke Local CLI:** The skill instructs the agent to run a local CLI command that passes the prompt and minimal required context to **Ollama** (`Qwen 32B`), without bloating the main context window with heavy tool definitions like an MCP.
4. **Integrate & Verify:** The cloud agent receives the CLI output, integrates it into the project context, runs tests/linters, and continues execution.

---

## 5. Remote Access (MacBook Pro -> Mac Studio) & WhatsApp Control

### Remote Connection (MacBook Pro -> Mac Studio)
- **Private Encrypted Network (e.g., Tailscale):** Connects your MacBook Pro and Mac Studio on a private mesh network without exposing router ports to the public internet or relying on dynamic IP addresses.
- **Persistent Sessions + Remote Access:** Run your work sessions on the Mac Studio inside a persistent terminal multiplexer (so processes keep running if your connection drops or you close your laptop) and use SSH or screen sharing over the private network when you want to work as if sitting at your desk.

### Mobile Interaction (WhatsApp -> Mac Studio)
- **Secure Bridge / Bot:** A lightweight service running on the Mac Studio receives your WhatsApp messages, forwards them to a local runner/agent, and returns status updates or results.
- **Minimum Security Guardrails:** Strictly restrict access to your authorized phone number/ID, limit allowed directories and commands, and use WhatsApp for status checks, triggering scoped tasks, or quick adjustments—saving heavy work and detailed code reviews for interactive sessions on the Mac Studio or MacBook Pro.

---

## 6. Recommended Setup Order

1. **Local Foundation on Mac Studio:** Install **Ollama**, pull **Qwen 32B** (quantization suited for 64GB RAM), and benchmark local speed and output quality in the terminal.
2. **Local CLI Wrapper for Ollama:** Create or install a lightweight CLI wrapper that accepts a prompt / file inputs and queries Ollama cleanly, returning only the requested output.
3. **Primary Terminal Agent + Skill:** Configure **Claude Code** (or **Codex**) and add a clear **skill** defining when and how to invoke the local CLI for repetitive tasks.
4. **Remote Access (Tailscale):** Connect the Mac Studio and MacBook Pro on your private network and verify reconnecting to a persistent terminal session.
5. **WhatsApp Integration (later):** Layer the WhatsApp bridge on top of the already stable and locally tested workflow.
