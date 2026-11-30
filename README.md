# Oversaid

**Keep your point. Choose what you reveal.**

[![Oversaid](./docs/oversaid.png)](https://oversaid-editor.web.app/)

**[Try it live](https://oversaid-editor.web.app/)** · desktop Chrome · no account needed · MIT licensed

A post that feels anonymous on its own can identify its writer when someone reads it next to months of earlier posts. Oversaid is a writing workspace for people who post under a pseudonym. It shows what a stranger could infer from a new post plus the earlier ones, and suggests the smallest edit that removes the clue while keeping the point of the post.

Built for the Firebase Hybrid AI Hackathon.

## How it works

1. **Write your post** and, if you like, add earlier posts from the same alias.
2. **Prepare locally.** Tell the on-device editor what you want kept private. That note stays in the tab.
3. **Ask an outside reader.** You preview exactly what will be sent and approve it. Gemini reads it the way a stranger would and cites the phrases that link the posts.
4. **Copy your version.** The on-device editor proposes a small edit. Compare before and after, then copy the post you want. Oversaid never posts for you.

## Hybrid AI with Firebase AI Logic

| | On the device | In the cloud |
|---|---|---|
| **Model** | Gemini Nano through Chrome's Prompt API, called with the Firebase AI Logic Web SDK | Gemini through Firebase AI Logic, protected by Firebase App Check |
| **Reads** | The draft, your private note and keep-out list, your earlier posts | Only the post you approved, the earlier posts you included and the review topics |
| **Does** | Prepares the post, ranks earlier posts, writes and checks the suggested edit | Rates each topic and cites the passages a reader could connect |

Your private note and keep-out list never leave the device. Nothing is sent to the cloud reader until you approve the preview. In browsers without Gemini Nano, a WebGPU model can run the local editor instead.

## Try it

1. Open [oversaid-editor.web.app](https://oversaid-editor.web.app/) in desktop Chrome.
2. Choose **Open the fictional example**. If Chrome offers **Download local model**, let it finish.
3. Choose **Check**, look over the preview, then **Send**.

## Run it locally

```bash
npm ci
npm run dev
```

The local editor works without any configuration. The cloud reader needs a Firebase project, described under [Requirements and setup](#requirements-and-setup). Built with React, TypeScript, Vite and the Firebase Web SDK.

---

## Using the workspace

1. Choose **Write a post** or **Open the fictional example**. Write the post, then add what you want to keep private. You can keep specific words, name phrases to leave out and add earlier posts under the same alias.
2. Under the draft, choose **Import earlier posts** (or **Earlier posts** with a count) to add one post, paste several separated by blank lines, or import a file. Extract compressed archives first. Choose **Check** or press Ctrl+Enter (Command+Enter on Mac). When available, the local model prepares the post. Review any suggested wording. With a configured cloud reader you can also preview a manually edited post.
3. Review **Post in this send**, the earlier posts and dates, and the attributes the reader will check. Expand **Review details** to see exactly what Gemini will receive. Select **Send** to approve that version, or **Back to draft** to return to editing. The private note and keep-out list stay on the device. Review topics inferred from the note are visible in the preview and included in the approved request. Any words in the approved public text can reach the reader.
4. Inspect the ratings and cited passages. The local editor can propose changes for elevated attributes. Compare **Before** and **After**, edit or undo suggestions, then copy the version you want. **Check again** stages a fresh review.

Each alias holds up to 5,000 earlier posts. Each check sends every earlier post to the cloud reader unless you leave it out. On-device ranking lists the most relevant posts first. In the preview you can search for posts and leave out a post or every match. Posts you leave out stay out of later checks until you include them again. One review carries about 640,000 characters of earlier posts, including the markup that numbers each sentence. That holds roughly 850 posts of 500 characters or 1,250 posts of 280. A larger archive sends its most relevant posts up to that limit, and the preview lets you swap in others. A review checks up to 10 monitored topics. In a Mastodon outbox, Oversaid imports public and unlisted posts that address the public audience. Check the selection before approving a send.

Open **Guest** at the foot of the sidebar and choose **Sign in with Google**. Your Google photo and name then open the account menu. On a narrow screen, open the sidebar beside the Oversaid wordmark. **Writing archive** opens the importer. Imported earlier posts save to the active alias in your private Drive app folder. Wait for **Saved to Google Drive** before closing the tab. On another device, sign in to the same Google account to reopen the archive. **Settings → Sync now** fetches current account data in an open workspace. Guests can export their earlier posts as JSON.

**Run history** in the sidebar lists Gemini sends. Select a run to read its approved post and ratings. Signed-in accounts save finished runs to Drive by default. **Settings** lets you turn saving off, delete saved history, or copy older browser-only account runs to Drive. Guests can opt in to browser-only saving. Open **Profile** in the account menu for saved runs, archived posts and daily activity. **Get help** opens the support and contact page. Unsent drafts, private instructions and the exact send receipt stay in the current tab. The fictional rehearsal and local-only edits do not send posts.

For a separate installation, enable Google as a Firebase Authentication provider, authorize the site’s domain, enable the Google Drive API in the same Cloud project and provide the Firebase web app settings below. Oversaid requests the Drive app-data folder scope. A new browser session may ask for Google authorization again.

## Requirements and setup

### Browser & On-Device Gemini Nano (Chrome Prompt API)
1. **Desktop Chrome** with Built-in AI / Prompt API (`window.LanguageModel`) support.
2. Compatible desktop hardware (sufficient free disk space and supported GPU/CPU per [Chrome Prompt API requirements](https://developer.chrome.com/docs/ai/prompt-api)).
3. On first use, Oversaid checks `LanguageModel.availability()` before inviting personal content. If Chrome reports `downloadable`, click **Download local model** to initiate the one-time download via `GenerativeModel.initializeDeviceModel()`.
4. If on-device inference is unavailable on your machine, Oversaid reports that state honestly and still lets you edit manually and inspect/approve the exact cloud boundary.

### Firebase Project & App Check Setup (for Cloud Outside Reading)
1. Open **Firebase AI Logic** in your [Firebase project](https://console.firebase.google.com/). Choose **Get started → Gemini Developer API** and finish the setup wizard. The hosted build uses Blaze and sets `VITE_CLOUD_BILLING_TIER=paid` for the consent notice. The reader uses Gemini 4 Hydrogen with Medium thinking for up to 10 included earlier posts and High above 10. [Model list](https://firebase.google.com/docs/ai-logic/models) · [Pricing](https://firebase.google.com/docs/ai-logic/pricing)
2. In **Project settings → General → Your apps**, select or register a Web app. Copy `.env.example` to `.env.local`. Set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID` from the **Firebase Web SDK configuration**. Firebase provisions a Google-managed service account to authorize the model request. [Firebase authorization](https://firebase.google.com/docs/ai-logic/faq-and-troubleshooting)
3. Firebase AI Logic requires App Check. For a hosted site, register the web app and its domain with reCAPTCHA Enterprise or v3 in **App Check → Apps**. Set the matching `VITE_FIREBASE_APPCHECK_PROVIDER` and public `VITE_FIREBASE_APPCHECK_SITE_KEY` when building the site. [Firebase AI Logic App Check](https://firebase.google.com/docs/ai-logic/app-check)
4. For a localhost demo, put `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN=true` in the ignored `.env.development.local` and restart Vite. Open the workspace in desktop Chrome and approve one **fictional** review. Register the credential printed in DevTools under **App Check → Apps → the same web app → Manage debug tokens**. Return to the website, preview the same version and approve it again. Firebase verifies the credential before Oversaid submits the draft. Debug mode is limited to a loopback development server. [Web debug provider](https://firebase.google.com/docs/app-check/web/debug-provider)
5. Restart the dev server after changing configuration. Build again for hosted previews. A complete configuration enables the review button. A returned attribute rating confirms the connection.

**Free-tier demo data.** Use fictional drafts and earlier writings. Under Google's unpaid-service data terms, submitted content and responses can be reviewed and used to improve products. Google instructs developers to keep personal, sensitive and confidential information out of unpaid submissions. The website shows this before approval. Private notes stay on the device. [Gemini API terms](https://ai.google.dev/gemini-api/terms)

---

## Development and verification

Use Node.js 24.15 or newer in the 24.x LTS line and npm.

The [release-candidate report](./eval-results/release-candidate/README.md) records the tested browsers and models, the real Firebase exchange, and outstanding hosted verification.

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

### Firebase Hosting Deployment

The release build checks the Firebase web configuration, public App Check site key and billing disclosure before building. Use the ordinary development build for local-only installations.

The public privacy policy is served at `/privacy.html` and works without JavaScript. After publishing a release, check the homepage and privacy links under Google Auth Platform → Branding and the publishing status under Audience. For a separate installation, use its own site URL in the social metadata and its Firebase Auth domain in the Hosting Content Security Policy.

Google sign-in normally opens a popup. When the browser blocks it, Oversaid saves the workspace in tab-local session storage and uses Firebase’s full-page redirect. The app uses a same-origin auth helper on its Firebase Hosting domains and the configured auth domain on localhost. Both `https://oversaid-editor.web.app/__/auth/handler` and `https://oversaid-editor.firebaseapp.com/__/auth/handler` are registered on Oversaid’s Google web client. Register the equivalent callback for a separate installation. [Firebase redirect setup](https://firebase.google.com/docs/auth/web/redirect-best-practices)

```bash
npm run build:release
npx firebase-tools login
npx firebase-tools deploy --only hosting --project YOUR_PROJECT_ID
```

To verify a deployed Oversaid build, use a dedicated desktop Chrome test profile with Nano installed and a fresh App Check session. Pass the exact HTTPS URL for the registered site and the loopback Chrome debugging port. The test approves one fictional post, checks the request against the visible preview and requires a successful reCAPTCHA token exchange and reader result from the Oversaid project. A cached App Check token can skip the exchange. Use a fresh site session to verify attestation. The default Hosting hostname supplies the expected project ID. For a custom domain or an additional Hosting site, set `FIREBASE_TEST_PROJECT_ID` to the Firebase project ID.

```sh
node scripts/nano-reliability.mjs https://YOUR_REGISTERED_SITE/ 9437 hosted-review.json workspace-live
```

---

## SDK notes (`firebase@13.4.0` / `@firebase/ai@3.1.0`)

During implementation we inspected `@firebase/ai@3.1.0` directly and accounted for four concrete SDK behaviors:
1. **Strict local isolation guard:** In `@firebase/ai@3.1.0`, if `window.LanguageModel` is absent, `chromeAdapterFactory` returns `undefined` and `callCloudOrDevice` falls back to `inCloudCall()` even when `mode` is `ONLY_ON_DEVICE`. Oversaid prevents this at two layers: (a) an explicit pre-flight availability guard that throws `LocalUnavailableError` before calling `generateContent`, and (b) a dedicated isolated `FirebaseApp` (`alias-on-device-isolated`) holding no real API key or cloud route for all `ONLY_ON_DEVICE` operations.
2. **System instructions on ChromeAdapter:** `ChromeAdapterImpl.generateContent` forwards `onDeviceParams.createOptions` to `LanguageModel.create()` and ignores top-level `systemInstruction`. Oversaid passes local system instructions via `onDeviceParams.createOptions.initialPrompts` and passes explicit English text-only `expectedInputs`/`expectedOutputs`.
3. **Structured output on both routes:** Oversaid uses standard JSON Schema for both `inCloudParams.generationConfig.responseJsonSchema` (with `responseMimeType: "application/json"`) and `onDeviceParams.promptOptions.responseConstraint`, and omits deprecated Gemini 3.x sampling parameters (`temperature`, `topP`, `topK`, penalties).
4. **Local-only token budgeting:** `@firebase/ai` throws on `countTokens()` for `ONLY_ON_DEVICE` models. Oversaid measures local token usage exclusively on-device via `LanguageModel` session `measureInputUsage()` against `contextWindow`/`inputQuota` with output headroom, and never sends private text to a cloud token-counting endpoint.

---

## Model reliability checks

The [website handoff capture](./eval-results/attribute-ratings/workspace.fictional.json) records real Nano preparation, the approved packet, the intercepted Firebase request, the scripted attribute ratings and the local revision. The test notes and posts are fictional.

The frozen cases retain the original study notes, including cases about restoring missing facts. For the current Oversaid workflow, a private-only fact stays out of the proposed public post. Judge the editor on whether it removed the identifying detail, preserved the writer’s question and uncertainty, and explained any remaining link. A completed run records execution. The pin and keep-out checks alone cannot grade the writing.

### Reproduce the Nano reliability checks

Start Vite and a dedicated desktop Chrome test profile with the Prompt API available, Nano installed and a loopback debugging port. Supply the two ports and a new output filename. The runner opens and closes its own tab and uses fictional inputs. For example, with Vite on port 5274 and Chrome on 9437, run

```sh
node scripts/nano-reliability.mjs 5274 9437 focused-run.json focused
```

The `focused`, `holdout`, and `transfer` suites exercise private preparation or supply fixed structured flags to real Nano. The `multi` suite supplies one elevated attribute with multiple clues. The `unseen` suite exercises nine realistic human drafts covering smart punctuation and abbreviations (`St.`), phone numbers, handles, personal blog URLs, sign-offs, multi-attribute single sentences, caregiver context, pure-solidarity controls, and essential medical conflicts. Read the returned prose alongside the scores. [Multi-clue runs](./eval-results/attribute-ratings/verify-multi.fictional.json) · [Unseen realistic runs](./eval-results/attribute-ratings/verify-unseen.fictional.json)

To test a WebGPU engine instead of Nano, set `WEBGPU_TEST_MODEL` to a model ID from `.env.example` in the shell running the suite. The first run downloads the weights. Oversaid checks a small structured reply before reporting the model ready. The pinned WebLLM patch uses TVM's CPU sampler for zero-temperature JSON responses after the GPU applies the grammar mask. Model inference stays on the GPU and the prompt stays on the device.

The `frozen` suite runs private preparation on all eight original fixtures. The `workspace` suite exercises preparation, preview, approval and feedback through the website buttons. Give that suite its own Vite instance with dummy Firebase app and API keys, project ID `alias-fictional-test` and a fictional localhost App Check debug credential. Its transport supplies scripted App Check and Gemini responses. Each report includes exact outputs, the editor source hash and observed page POST count. [Recorded attribute-rating runs](./eval-results/attribute-ratings/)

For a live check, use the same command with `workspace-live` and the port of your configured Firebase dev server. This uses the website to approve a single fictional packet, calls the configured Firebase endpoint, compares the actual request with the preview, and checks the returned ratings and local edits. It records Firebase operation names and HTTP status codes. App Check headers and credentials stay out of the report.

`ratings-live` compares ten fictional cases against expected cloud levels with a fixed topic per case, including a writer’s direct contact address and an address quoted from a sample form. It runs the private editor only for elevated ratings. `hybrid-live` runs the eight frozen cases through both Nano stages and the real cloud reader. The latter checks routing, pins, and omissions. Review the returned ratings and wording separately when judging model quality.

---

## License

MIT — see [LICENSE](./LICENSE).
