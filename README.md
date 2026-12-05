# Northstar Company AI

An internal knowledge assistant prototype based on the “Company AI · 8 Layers” guide. Northstar demonstrates how retrieval, access policy, guarded model calls, human-confirmed actions, caching, and evaluation can fit into one product flow.

> This is a portfolio demo with sample identities and sample company policies. It is not production authentication, an HR system, or a security boundary for real company data.

## Preview

Run the app in local demo mode with no account or API key:

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Switch between Maya (employee), Arjun (HR), and Sam (admin) from the profile selector. Ask about leave, remote work, expenses, or security. HR/admin profiles also have access to traces and the evaluation page.

### Optional OpenAI model provider

The app uses a deterministic local adapter by default. To enable model-generated answers, copy `.env.example` to `.env`, add an API key, and start the app again:

```sh
cp .env.example .env
# Edit .env and set OPENAI_API_KEY
npm start
```

`OPENAI_MODEL` selects the Responses API model. The key is read by the Node server and is never sent to the browser. The optional provider sends the user question and the role-filtered policy excerpts to the model; do not add sensitive real-company data to this demo.

## Architecture

```mermaid
flowchart LR
    U[Demo profile] --> G[Guardrail and role policy]
    G --> R[Role-filtered keyword retrieval]
    R --> C{Private cache}
    C -->|miss| P[Versioned prompt]
    P --> M[Local adapter or OpenAI Responses API]
    M --> S[PII redaction and source labels]
    S --> T[Minimized local trace]
    U -->|confirm| A[Leave request tool]
    A --> T
    T --> E[HR/admin observability and evals]
```

## What it demonstrates

- **Identity and RBAC:** server routes use one of three selectable demo identities. Document permissions are applied before retrieval; HR-only material is excluded for employee profiles. Observability and eval routes are role-checked server-side.
- **RAG:** a small role-filtered JSON corpus is searched with keyword scoring and a few policy synonyms. Answers show source titles. The UI does not expose restricted document text to the browser.
- **Model boundary and prompt versioning:** an optional Node-side OpenAI Responses API adapter uses the prompt in `prompts/company-assistant.json`. Without a key, the local deterministic adapter keeps the project usable.
- **Guardrails:** common instruction override attempts are blocked, output email/phone patterns are redacted, and retrieved text is labeled as untrusted reference material in the model instructions.
- **Human-approved tool:** the leave request flow collects a date and reason, shows a review dialog, then persists the request only after confirmation.
- **Cache and routing:** exact normalized questions are cached for five minutes by demo user and prompt version. A lightweight query-length heuristic labels the fast/reasoning path; it is not an LLM router.
- **Observability and evals:** traces store minimized/redacted queries, source titles, latency, model/provider, prompt version, and model-token usage when available. A small deterministic evaluation set checks representative retrieval and access cases. Helpful/unhelpful feedback can be recorded.
- **Persistence:** traces, feedback, and sample leave requests are stored in `data/runtime.json`, which is ignored by Git.

## Project structure

```text
server.js                     HTTP routes and request orchestration
src/assistant.js               Role policy, retrieval, demo answers, guardrails
src/model-provider.js          Local adapter and optional OpenAI Responses client
src/store.js                   Small local JSON persistence layer
src/load-env.js                Dependency-free .env loader
prompts/company-assistant.json  Versioned assistant instructions
data/docs.json                 Sample role-scoped company policies
public/                        Responsive assistant, knowledge, eval, and trace UI
```

## Stack

Node.js 18+, built-in HTTP server and `fetch`, vanilla JavaScript, and static HTML/CSS. No runtime dependencies or build step.

## Resume-ready project summary

**Northstar Company AI — role-aware internal knowledge assistant**

- Built a full-stack assistant prototype with server-side role-filtered retrieval, source-grounded answers, prompt injection checks, and PII redaction.
- Added an optional server-side OpenAI Responses integration with versioned prompts, per-user caching, request traces, model-token tracking, and a deterministic evaluation suite.
- Implemented a human-confirmed leave-request tool and a responsive operations console for document access, traces, and eval results.

## Demo limits and next steps

The demo identities are selected in the browser and are not authenticated; a user can impersonate another sample profile. Replace them with verified OAuth/SSO claims before using this pattern with real data. Keyword matching is not vector search, policy data is illustrative, and the leave tool writes to a local JSON file instead of an HR platform. The guardrails are heuristic and cannot guarantee safety. Production use would also need durable database storage, rate limits, access auditing, retrieval-quality evaluation, and deployment-specific privacy controls.
