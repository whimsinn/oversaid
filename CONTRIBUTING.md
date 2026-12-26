# Contributing

Thanks for helping. This is a small project run by one person, so replies can take a while.

## Set up

Use Node.js 24.15 or a later 24 release.

```bash
npm ci
npm run dev
```

You do not need Firebase or an API key. The fictional example runs with a scripted review.

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

- Keep each pull request to one change. For anything large, open an issue first.
- Add a test when you fix a bug.
- Use made-up posts and names in tests, issues and screenshots. Never paste real private writing.
- Never commit keys. `.env.local` is ignored by git.

## The rule that must hold

A cloud request holds only what the writer approved in the preview. The private note, the list of keep-out phrases and the list of words to keep are never added to it. Cloud requests are built from an allow-list in `src/domain/boundary.ts`, and `src/domain/__tests__/boundary.test.ts` checks it. If your change touches either file, say so in the pull request.

If you add, remove or upgrade a package that ends up in the website, update `public/third-party-notices.txt` too. It is kept by hand.

[How the code is laid out](./docs/architecture.md)
