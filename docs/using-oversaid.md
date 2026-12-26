# Using Oversaid

## Check a post

1. Choose **Write a post** and write your draft.
2. Choose **Add what to keep private** to add a private note. **Editing instructions** there also takes the point of the post and phrases that must stay out. To protect wording, select it in the post and choose **Keep these words**.
3. Choose **Import earlier posts** to add one post, paste several with a blank line between them, or import a file.
4. Press **Check**, or Ctrl+Enter (Command+Enter on Mac). If an on-device model is ready, it looks at the draft first and may suggest wording. If it does, keep or restore each edit, then choose **Continue to Gemini** to open the preview. The button names your own provider if you chose one.
5. Look over the preview. Uncheck any earlier post you want to leave out. In a long list, you can search and leave out every match. **Review details** shows the topics, the model and the full text to send.
6. Press **Send** to approve that version, or **Back to draft**.
7. Read the ratings and the phrases behind them. Compare **Before** and **After**, keep or undo each edit, then copy the post. Suggested edits can miss a clue or change your meaning, so read them first.

**Check again** prepares a new review. Nothing is sent until you approve it.

## Browsers and on-device models

Writing, importing and cloud reviews work in a current browser. On-device edits need one of these:

- **Gemini Nano** in desktop Chrome, on a computer that meets [Chrome's requirements](https://developer.chrome.com/docs/ai/prompt-api). Choose **Download local model** if Chrome offers it.
- **A WebGPU model** in a browser and graphics card that support it. The files are about 2.4 to 5 GB. They come from Hugging Face and GitHub, which see your IP address but not your writing.

Without either, you can still edit by hand and send reviews.

## Earlier posts

Unzip an archive first, then choose the posts file, such as Mastodon's `outbox.json` or X's `tweets.js`. Reddit exports, Oversaid JSON, CSV and plain text also work. From Mastodon, Oversaid imports public and unlisted posts only.

- Each alias holds up to 5,000 earlier posts. If syncing two devices goes over that, the rest move to a second alias, such as “Work (2)”.
- Every earlier post goes into a review unless you leave it out. Posts you leave out stay out until you include them again.
- One review holds roughly 800 to 1,000 earlier posts of 500 characters. A model with a smaller limit holds less. If your archive is larger, the most relevant posts go first and you can swap in others.
- One review checks up to 10 topics.

## Free reviews and API keys

The included reader gives each browser two free reviews. The fictional example is scripted until you change it, so it uses neither. A review that Gemini refuses or cannot run is not counted. One that you stop, that times out or that loses its connection after sending is counted, because the text may already have arrived. **Upgrade** is a placeholder; there are no paid plans.

To use your own provider, open **Settings → Cloud model** and paste an API key from OpenAI, Anthropic, Google, OpenRouter, xAI, Mistral, DeepSeek or Groq. Oversaid checks the key by loading that provider's model list. Reviews then go straight from your browser to the provider, which bills you. OpenRouter passes the text to the company running the model.

If the provider rejects a request, Oversaid may send the same approved text to that provider once more without optional model settings. If you switch to a model that fits fewer posts after a failed review, choose **Preview current draft** to see which posts fit before sending.

The key is kept in this browser's storage, so anyone using this browser profile could read it. Remove it in **Settings** on a shared computer.

## Accounts and saved reviews

Open **Guest** at the foot of the sidebar and choose **Sign in with Google**. Earlier posts then save to a hidden app folder in your own Google Drive. Before closing the tab, open **Settings** from the same menu and check that it says **Saved to Google Drive**. On another device, sign in to the same account. Google may ask you to approve access again in a new browser session. **Settings → Sync now** fetches the latest copy. On a narrow screen, the button beside the Oversaid name opens the sidebar.

Without an account, choose **Export** in your earlier posts to keep them as a JSON file. Import that file next time.

**Run history** lists the reviews you sent. When signed in, the latest 300 are saved to Drive by default, each with the approved post and its ratings. Guests can choose to save them in the browser. **Settings** turns saving off or deletes saved history. **Profile** in the account menu shows your activity, and **Get help** has the contact address.

Drafts and private notes are not saved to Drive, and reloading clears them. If your browser blocks the Google sign-in window, Oversaid keeps a copy of the whole workspace, private note included, in that tab's session storage while you sign in, and removes it when you return.
