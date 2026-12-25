# Working with mocks

The web app can run without a server: [Mock Service Worker](https://mswjs.io) then answers its requests in the browser. The browser tests
in `apps/web/e2e` work that way, and it helps when only the pages change. Everything else is better tried against the
[real server](../README.md).

```bash
VITE_USE_MSW=true pnpm dev:web
```

The app is at <http://localhost:5173>. Without a session you are an administrator, as with `AUTH_DISABLED=true`. To try signing in, choose
"Keluar" and use `admin@contoh.go.id`, `operator@contoh.go.id` or `pengamat@contoh.go.id` with the password `kata sandi contoh`. The
links `/accept-invite#token=invite-ok` and `/reset-password#token=reset-ok` work; other tokens are refused.

`?scenario=` in the address chooses other data; `src/mocks/data/scenarios.ts` lists them. A production build never uses the mocks.

## Changing them

- `src/mocks/handlers.ts` and the files next to it answer the requests; `src/mocks/data` holds the data.
- **The server decides.** Change it first, record its answers anew as described in
  [CI, Releases and Deployment](ci-cd-pipeline.md#when-one-of-these-fails), then correct the mock until `api-contract.test.ts` passes.
- A feature that exists in the mocks only is not a feature.
- When a new version of MSW comes in: `pnpm --filter @petakeu/web exec msw init public` renews `public/mockServiceWorker.js`.
