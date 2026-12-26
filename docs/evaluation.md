# How the models are tested

`npm test` uses fake models. To see how real ones behave, `scripts/nano-reliability.mjs` drives the app in Chrome and records what they return. All posts are fictional.

A finished run shows that the models ran, not that the writing is good. Read the suggested text as well as the scores.

## Not measured yet

The included reader moved to Gemini Helium after every result below was recorded. Its review quality has not been measured.

The recorded cloud reviews used other models: Gemini 4 Hydrogen, Gemini 3.8 Flash, Gemini 3.5 Flash-Lite, or GPT-6.1 Terra High in the five `terra-nano` files. A few early files do not name one. The release candidate used Gemini 4 Hydrogen.

## Run it

You need the Vite dev server and a separate desktop Chrome profile with Gemini Nano installed and remote debugging on. With Vite on port 5274 and Chrome on 9437:

```bash
node scripts/nano-reliability.mjs 5274 9437 focused-run.json focused
```

The script opens and closes its own tab. The third value is a new output file. The last is the suite:

| Suite | What it does | Calls the cloud |
|---|---|---|
| `focused`, `holdout`, `transfer` | On-device preparation, and edits with fixed findings | No |
| `multi` | One topic with several clues | No |
| `unseen` | Nine realistic drafts with phone numbers, handles, blogs and more | No |
| `frozen` | On-device preparation of the eight original cases | No |
| `workspace` | The whole website, with scripted cloud replies | No |
| `workspace-live` | The whole website with one real review | Yes |
| `ratings-live` | Ten cases against expected ratings, one set topic each. The editor runs only when a rating is elevated | Yes |
| `hybrid-live` | The eight original cases through both models | Yes |

The live suites use your Firebase project and its quota. They record the names and status codes of Firebase requests, but not App Check headers or keys. `workspace-live` also compares the request that was sent with the preview.

`hybrid-live` checks that the right model ran and that kept words and left-out phrases were respected. It does not judge the writing.

`workspace` needs its own dev server with dummy Firebase app and API keys, the project ID `alias-fictional-test` and a made-up App Check debug token.

To test a WebGPU model instead of Nano, set `WEBGPU_TEST_MODEL` to a model ID from `.env.example`. The first run downloads the model.

The eight original cases still carry their first study notes, and some ask for a missing fact to be restored. Oversaid now keeps a fact that appears only in the private note out of the post. Judge an edit by whether it removed the identifying detail, kept the writer's question and doubts, and explained any link that remains.

## Recorded results

These are snapshots of earlier versions and models. They do not describe the current build.

In these files `rejectedEditsCount` and `rejectedFindingsCount` are always 0, because nothing counted them. Do not read them as results.

- [Release candidate, November 2026](../eval-results/release-candidate/README.md), made before the site was first published
- [Known weak spots of Gemini Nano](../eval-results/nano-failures.md)
- [Whole-website run](../eval-results/attribute-ratings/workspace.fictional.json), with real Gemini Nano and scripted ratings
- [Several clues](../eval-results/attribute-ratings/verify-multi.fictional.json) and [realistic drafts](../eval-results/attribute-ratings/verify-unseen.fictional.json)
- [All rating runs](../eval-results/attribute-ratings/)
