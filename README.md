# Oversaid

**What could someone learn from your posts?**

One post on an anonymous account says little. Read next to months of older ones, it can point to you. Oversaid checks a draft against your earlier posts, shows which phrases give you away, and suggests the smallest edit that keeps your point.

**[Open Oversaid](https://oversaid-editor.web.app/)** · free to try · no account needed · MIT license

**[Watch the two-minute demo](https://oversaid-editor.web.app/oversaid-film.mp4)** · [Film source and soundtrack](./film/)

[![Oversaid's home page: four fictional posts narrow a writer down from anyone to one island in New York](./docs/landing.png)](https://oversaid-editor.web.app/)

## Try it

1. Open [Oversaid](https://oversaid-editor.web.app/) in desktop Chrome and choose **Open the fictional example**.
2. Press **Check example**, then look over the preview. It lists every earlier post a real review would send.
3. Press **Rehearse**. The example always gets a scripted review: no AI runs, nothing is sent and neither of your two free reviews is used.
4. Change the example's post, private note or earlier posts to try the real thing. The button then says **Send**, and on the live site each review uses one of your free ones.

To check your own writing, choose **Write a post**, then **Import earlier posts**. Mastodon, X and Reddit exports work, and so do CSV, JSON and plain text. If you see **Download local model**, choose it to get suggested edits. The download can be several gigabytes. You can skip it and still get ratings. [Full guide](./docs/using-oversaid.md)

## How it works

![The scripted example after a review: the tram stop became the transit stop, with the earlier posts it linked to](./docs/review.png)

| | Runs on | Reads |
|---|---|---|
| **The editor** suggests edits | Your device: Gemini Nano in Chrome, or a model you download that runs on your graphics card | Your draft, your private note and your earlier posts |
| **The outside reader** looks for clues the way a stranger would | The cloud: Gemini Helium, which is included, or a provider you choose with your own API key | Only what you approve in the preview |

You decide which edits to keep, then copy the post. Oversaid never posts for you.

The included reader gives each browser two free reviews. After that, add your own API key in **Settings** from OpenAI, Anthropic, Google, OpenRouter, xAI, Mistral, DeepSeek or Groq.

## Privacy

- **You approve every review.** The preview shows the exact post, earlier posts, dates and topic names. Open **Review details**, then **Show text to send**, for the full text. Oversaid adds only its own fixed instructions and the reply format.
- **Your private note is never put in a review.** Neither are your keep-out phrases. Topic names worked out from them, such as "Employer", are sent. **Review details** in the preview shows them and lets you remove them.
- **What you approve does leave your device.** If a private detail is in the post itself, the reader gets it. Oversaid warns you when a phrase you listed is still there. A sent review cannot be recalled.
- **Reloading clears your draft.** Earlier posts go too, unless you sign in or export them.
- **Signing in is optional.** It saves your earlier posts to a hidden app folder in your own Google Drive. It also saves each post you send for review with its ratings, until you turn that off in **Settings**.
- **Your API key stays in this browser** and goes only to that provider. Reviews then follow that provider's terms.
- **Model downloads.** Files for a WebGPU model come from Hugging Face and GitHub, which see technical details such as your IP address but not your writing.

The [privacy policy](https://oversaid-editor.web.app/privacy.html) covers the rest, including Google's browser check.

A clear result means the reader found nothing for the topics it checked. It does not promise that nobody can recognize you. Suggested edits can miss a clue or change your meaning, so read them before you copy the post.

## Run it yourself

You need [Node.js](https://nodejs.org/) 24.15 or a later 24 release.

```bash
git clone https://github.com/whimsinn/oversaid.git
cd oversaid
npm ci
npm run dev
```

Open the address it prints. The fictional example works straight away, with a scripted review. For real reviews, add your own API key in **Settings**.

To offer the included reader and Google sign-in on your own site, follow [Self-hosting](./docs/self-hosting.md).

## Contributing

Bug reports and small fixes are welcome. Start with [CONTRIBUTING.md](./CONTRIBUTING.md). Report security problems [privately](./SECURITY.md).

- [How the code is laid out](./docs/architecture.md)
- [How the models are tested](./docs/evaluation.md)

## License

[MIT](./LICENSE). The website also ships fonts and code by others under their own licenses. See the [third-party notices](./public/third-party-notices.txt). One of them, WebLLM (Apache-2.0), is [changed by a small patch](./docs/architecture.md#the-webllm-patch).

Built for the Firebase Hybrid AI Hackathon.
