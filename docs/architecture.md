# How the code is laid out

Oversaid is a React and TypeScript app built with Vite. It has no backend.

| Folder | What is in it |
|---|---|
| `src/App.tsx` | The workspace: ties the state, models and storage together |
| `src/domain` | Rules with no interface: what may be sent, imports, topics, relevance, checking replies |
| `src/ai` | The on-device editor, the cloud readers and their setup |
| `src/storage` | Google sign-in, Drive sync, saved runs and API keys |
| `src/ui` | Screens and styles |
| `src/eval`, `scripts`, `eval-results` | [Model tests](./evaluation.md) and their recorded results |

## The models

- **On the device:** Gemini Nano, called through the Firebase AI Logic SDK, or a WebGPU model run by WebLLM.
- **In the cloud:** Gemini Helium through Firebase AI Logic, with Firebase App Check. With the writer's own key, the browser calls that provider directly.

The reader thinks at medium when a review includes up to 10 earlier posts, and at high above that. `cloudThinkingForPostCount` in `src/domain/types.ts` sets this. The same rule applies to reviews with the writer's own key, for models that accept such a setting.

## What may be sent

`buildCloudReviewPayload` in `src/domain/boundary.ts` copies only the approved draft, the included earlier posts with their dates and IDs, and the topic names. A second check rejects any other field. The preview's **Show text to send** uses the same function as the request.

The model's reply is checked too: a quote that does not appear in the text that was sent is dropped.

## Notes on the Firebase SDK

Checked against `firebase@13.4.0` and `@firebase/ai@3.1.0`. Check these again when you upgrade.

1. **On-device mode can fall back to the cloud.** If `window.LanguageModel` is missing, the SDK calls the cloud even with `ONLY_ON_DEVICE`. Oversaid checks that the model exists first, and runs on-device calls through a separate Firebase app that has no real key.
2. **On-device system instructions are ignored at the top level.** Oversaid passes them through `onDeviceParams.createOptions.initialPrompts`.
3. **Structured replies** use `responseJsonSchema` in the cloud and `responseConstraint` on the device. Oversaid leaves out `temperature`, `topP`, `topK` and penalties in the cloud, because they are deprecated for Gemini 3 models.
4. **`countTokens()` throws for on-device models.** Oversaid measures with the browser's own session and never sends private text to a cloud counter.

## The WebLLM patch

`patches/` holds a fix for `@mlc-ai/web-llm`, applied by `npm ci`. WebLLM is licensed under Apache-2.0, and this patch modifies it. For JSON replies at temperature zero, it picks the next token on the CPU, because the graphics card can return an invalid one on some computers. The model still runs on the graphics card and the text stays on the device.
