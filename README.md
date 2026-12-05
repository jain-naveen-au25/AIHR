# Northstar Company AI

A runnable internal assistant demo based on the supplied “Company AI · 8 Layers” guide. It demonstrates an end-to-end product flow with role-aware access, policy retrieval, safe tool confirmation, a private per-user cache, basic guardrails, request traces, and an evaluation set.

## Run locally

Requires Node.js 18 or newer. No package install is needed.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000). Use the profile selector to switch between Maya (employee), Arjun (HR), and Sam (admin). Observability and evals are restricted to HR and admins.

## Demo behavior

- Answers are built from the local sample policies in `data/docs.json`; this is a deterministic demo adapter, not a connected model provider.
- Every request retrieves only documents allowed for the selected role. Employees cannot access compensation material.
- Input checks block common instruction override attempts, and output email/phone strings are redacted.
- Identical questions are cached by account ID, so one user's private answer cannot be served to another.
- “Request time off” gathers a date and reason, then submits only after explicit confirmation.
- Traces and a small five-case eval suite appear in the HR/admin workspace.

## Production integration notes

The server owns the provider boundary; browser code never contains a model API key. Replace the deterministic answer adapter in `server.js` with a hosted or self-hosted model client, keep provider credentials server-side, and add your OAuth/SSO identity provider and policy enforcement before connecting real company systems. The sample users, policies, and evaluation cases are illustrative. The demo uses lightweight keyword retrieval and heuristic guardrails, which are not production-grade semantic retrieval or security controls.
