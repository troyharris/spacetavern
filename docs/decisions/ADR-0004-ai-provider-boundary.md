# ADR-0004 — AI Provider Boundary

Status: Accepted · 2026-07-19

## Context

The raw concept said "uses the OpenAI API in a model-agnostic way"; the core principles demand that the application not depend on one model name and that different tasks may use different models. The game will run on players' machines with their own keys and model preferences (including local models). We need one boundary that keeps every model/provider specific detail out of game logic.

## Decision

**A single thin client speaking the OpenAI-compatible chat/completions API shape, with per-task configuration.**

1. The `ai/` module (`11`) is the only code that talks to a model. It exposes typed task calls (`narrate_beat`, `resolve_player_action`, …) and knows nothing about the game.
2. Configuration maps **task → {endpoint, model, structured-output mode, timeout}**. Endpoints are `{baseUrl, apiKey}` pairs. No model or provider name appears anywhere outside config.
3. The OpenAI-compatible shape is the wire protocol because it is the de-facto standard: OpenAI, OpenRouter, Ollama, vLLM, LM Studio, and most gateways speak it — including gateways that front Anthropic and Google models. One code path, one test surface, maximal player choice.
4. Structured output uses the endpoint's JSON-schema mode when configured, degrading to instructed-JSON + robust extraction otherwise — our own validation ladder (`09`) is the real guarantee either way; provider features are an optimization.
5. Model qualification (the layer-4 eval harness, `13`) is how a configuration earns "recommended" status; agnosticism is verified, not assumed.

## Alternatives considered

- **Multi-provider abstraction with native adapters (OpenAI + Anthropic + …)** — native structured-output/tool features per provider are nice, but it doubles+ the code paths, mocks, and failure matrices a solo dev must maintain; gateways already bridge providers to the compatible shape. Rejected.
- **Single hardcoded provider/model** — simplest today, violates two core principles, and strands players without that provider. Rejected.
- **LLM framework dependency (LangChain-class)** — imports a large moving abstraction to solve a problem our thin client + zod ladder already solves; obscures the exact prompts/requests we need to log and test. Rejected.

## Consequences

- Players choose cost/quality freely (per-task, per ADR-0005), including fully local play via Ollama-class endpoints.
- Native Anthropic/Gemini API features are accessible only through compatible gateways; if a must-have native capability ever appears, this boundary is where an adapter would slot in (the task interface doesn't change).
- The compatible "standard" has dialect quirks (structured-output support varies); mitigated by explicit per-endpoint config flags and the qualification harness rather than runtime detection.
- All requests/responses flow through one choke point → uniform logging (`ai_log`), retry ladder, timeouts, and cost accounting.

## Amendment

- 2026-08-08 — ADR-0007 removes fallback-model configuration and makes valid AI configuration a
  startup requirement. The provider boundary and per-task mapping remain unchanged.
