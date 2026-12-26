# Oversaid release candidate

> **Historical snapshot.** This describes the build of November 30, 2026, before the site was first published. The app, its cloud model and its tests have changed since. For the current state, see [How the models are tested](../../docs/evaluation.md).

Checked November 30, 2026 UTC on Windows with desktop Chrome 158. All writing in these runs is fictional.

The default Firebase Hosting URL returned HTTP 404 at the time of this report, before the first deployment. The pre-deployment tests below are historical. Run the hosted smoke test against the HTTPS URL after deploying. [Hosting instructions](../../docs/self-hosting.md#deploy) · [Pre-deployment URL check](./hosted-check.json)

| Check | Observed result |
| --- | --- |
| Clean install and build | `npm ci` applied the pinned WebLLM patch. TypeScript and the Vite production build passed. |
| Automated tests and dependencies | The pre-deployment snapshot passed 100 tests across 10 files. The full npm audit reported zero known vulnerabilities. |
| Live Nano and Firebase | Local preparation, approval, cloud reading and local revision completed. App Check and Gemini each returned HTTP 200. The one model request matched the preview and omitted the private-only color. An earlier reader request timed out and another received a busy response. The app required fresh approval to try again. [Live capture](./nano-live.fictional.json) |
| Website model picker | With the Chrome Prompt API unavailable, each of the three selected models downloaded or loaded its cached weights, passed a structured readiness check, and revised the post. The reader transport supplied fixed ratings. Each run checked approval and the exact outgoing packet. [Qwen 9B](./qwen-9b.fictional.json) · [Qwen 4B](./qwen-4b.fictional.json) · [Gemma E2B](./gemma-e2b.fictional.json) |
| Writing cases | Nano passed nine held-out cases, including preserving a medical relationship essential to the question. Qwen 4B passed seven focused cases. The reports contain the drafts, proposed wording and outstanding disclosures. [Nano cases](./nano-unseen.fictional.json) · [Qwen cases](./qwen-4b-focused.fictional.json) |
| Local rehearsal | The production bundle completed the fictional rehearsal with local inference unavailable, zero browser exceptions and zero page POSTs. [Rehearsal capture](./production-rehearsal.json) |
| Production WebGPU edit | Qwen 4B removed an email address and preserved the question. Opening the accepted version for further editing immediately showed that wording. The compiled app recorded zero browser exceptions and zero page POSTs. [Production capture](./production-webgpu.fictional.json) |

Archive and Drive tests cover audience filtering, alias isolation, serialization, retry and recovery after a lost upload response. Drive OAuth and cross-device sync were not exercised with a live Google account. Browser model verification covered this Chrome installation.
