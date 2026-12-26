# Self-hosting

Oversaid is a static site with no server of its own. Without any setup, people can edit on their device and use their own API keys. A Firebase project adds the included Gemini reader and Google sign-in.

## Make it yours first

A fork still carries the original site's details. Change these before you publish:

| File | What to change |
|---|---|
| `src/ui/AccountMenu.tsx` | `supportEmail`, which receives help requests and bug reports |
| `public/privacy.html` | The contact, the date and anything you do differently. This is your policy, so read all of it |
| `index.html` | The site address in `og:url` and `og:image` |
| `firebase.json` | The sign-in name and support email under `auth`, and `oversaid-editor.firebaseapp.com` in the Content Security Policy, which becomes your own auth domain |

## Set up the Gemini reader

1. In the [Firebase console](https://console.firebase.google.com/), open **Firebase AI Logic** and choose **Get started → Gemini Developer API**. See the [models](https://firebase.google.com/docs/ai-logic/models) and [prices](https://firebase.google.com/docs/ai-logic/pricing). The model is Gemini Helium, set by `PINNED_CLOUD_MODEL` in `src/domain/types.ts`. It thinks at medium for up to 10 earlier posts and at high above that, so large reviews cost more.
2. In **Project settings → General → Your apps**, add a web app. Copy `.env.example` to `.env.local` and fill in at least `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID`. You do not need a Gemini API key: Firebase [authorizes the requests](https://firebase.google.com/docs/ai-logic/faq-and-troubleshooting) with a service account that Google manages.
3. In **App Check → Apps**, register the web app and its domain with reCAPTCHA v3 or Enterprise. Set the matching `VITE_FIREBASE_APPCHECK_PROVIDER` and `VITE_FIREBASE_APPCHECK_SITE_KEY`. Reviews do not run without [App Check](https://firebase.google.com/docs/ai-logic/app-check).

   Before publishing, check that the Firebase console shows App Check enforcement for **Firebase AI Logic**. Do not enforce App Check for **Authentication**. Oversaid's sign-in never sends an App Check token, so enforcing it there would block Google sign-in for everyone.
4. Set `VITE_CLOUD_BILLING_TIER` to `paid` if the project is on the Blaze plan, or `free` if not. It decides which notice people see before they send.
5. Restart the development server, or build again, after changing any of these settings.

On the free tier, Google may review submitted text and use it to improve its products, so use fictional posts only. Google asks developers not to send personal or confidential information there. [Gemini API terms](https://ai.google.dev/gemini-api/terms)

The two free reviews are counted in each browser, and clearing site data resets them. Set a budget alert and quotas in Google Cloud, because you pay for this reader.

### Try it on localhost

1. Put `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN=true` in `.env.development.local` and restart `npm run dev`.
2. Send one fictional review. It fails, and the browser console prints a debug token.
3. Register the token under **App Check → Apps → your web app → Manage debug tokens**, then send again. [Debug provider](https://firebase.google.com/docs/app-check/web/debug-provider)

Debug tokens work only on the local development server.

## Set up Google sign-in

1. Enable **Google** in Firebase Authentication and add your domain under **Authorized domains**.
2. Enable the **Google Drive API** in the same Google Cloud project.
3. On the project's Google web client, register these return addresses. Google sends people back through them after they sign in.
   - `https://YOUR_PROJECT_ID.web.app/__/auth/handler` and `https://YOUR_PROJECT_ID.firebaseapp.com/__/auth/handler`. On these two addresses the site signs in through itself.
   - Anywhere else, including localhost and a custom domain, it uses `VITE_FIREBASE_AUTH_DOMAIN`, or `YOUR_PROJECT_ID.firebaseapp.com` if that is empty. If you set another domain there, register its `/__/auth/handler` address too.

   [Redirect setup](https://firebase.google.com/docs/auth/web/redirect-best-practices)
4. In Google Auth Platform, check the homepage and privacy links under **Branding** and the publishing status under **Audience**.

Oversaid asks only for the Drive app-data folder.

## Deploy

```bash
npm run build:release
npx firebase-tools login
npx firebase-tools deploy --only hosting --project YOUR_PROJECT_ID
```

`build:release` stops if a needed Firebase setting, the App Check provider or the billing tier is missing. Check that its "verified" line shows the right project, provider and billing tier. Use `npm run build` for a site without Firebase, then serve the `dist` folder from any static host. Copy the headers from `firebase.json` if you use another host.

Serve `dist` at the root of your domain. Hosting under a path such as `/oversaid/` requires changing Vite's base path and the site's root-relative links. The release build includes the demo at `/oversaid-film.mp4`.

Keep `--only hosting`. A plain `deploy` also covers the `auth` section of `firebase.json`.

### Undo a release

In the Firebase console, open **Hosting → Release history**, find the last good release, open its menu and choose **Roll back**. This brings back the earlier site files and does not touch anyone's Drive data. Console settings, such as App Check, stay as they are. Reload the site in a private window to check it. To go forward again, build and deploy as above. [Manage releases](https://firebase.google.com/docs/hosting/manage-hosting-resources)

## Check the live site

Use a separate desktop Chrome profile with Gemini Nano installed, a fresh site session and remote debugging on a local port:

```bash
node scripts/nano-reliability.mjs https://YOUR_SITE/ 9437 hosted-review.json workspace-live
```

This sends one fictional post and checks the request against the preview. It passes only if the site also gets a new App Check token, so a browser that already holds one can fail. For a custom domain or an additional Hosting site, set `FIREBASE_TEST_PROJECT_ID` to your project ID. [More about the test script](./evaluation.md)
