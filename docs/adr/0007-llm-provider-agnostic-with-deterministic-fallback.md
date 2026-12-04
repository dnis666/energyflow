# ADR 0007 — Provider-agnostic LLM layer with a deterministic local engine

Status: accepted · 2026-12-04

## Decision
The intelligence service talks to an OpenAI-compatible chat-completions API when configured
(`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`), and otherwise uses a deterministic engine that
answers the supported intents with the same tools (calls to domain APIs with the caller's
token) and templated explanations. Tools are read-only. The assistant can only *propose*
sensitive actions; a human approves them in the owning service.

## Consequences
- + Runs offline, reproducible tests and evaluation datasets.
- + Numbers in answers always come from tool results (source attribution), never from the model.
- − The local engine covers a fixed set of intents; free-form questions outside them are declined with guidance.
