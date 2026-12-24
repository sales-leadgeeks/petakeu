# ADR-013: Own Accounts, Sessions and Tokens

## Status
Accepted (2026-12-24). Supersedes ADR-007.

## Context
The API trusted any JWT signed with `AUTH_SECRET`, but nothing issued one: there were no accounts, no sign-in page and no way
to end someone's access. The web app read a token from browser storage, where any script can take it. Without `AUTH_SECRET`,
every visitor was treated as an administrator.

## Decision
1. **Petakeu has accounts** (`users`). People join by invitation. The first administrator comes from the `create-admin`
   command, which prints a one-time link. There is no default password.
2. **A sign-in is a database row** (`user_sessions`). The access token lives 10 minutes and names that row; the server
   reads the row and the account on every request, so a changed role, a disabled account or a sign-out takes effect at once.
   This costs one primary-key lookup per request.
3. **The refresh token** is random, sits in an `HttpOnly`, `SameSite=Strict` cookie limited to `/api/auth`, is replaced each
   time it is used, and is stored only as a hash. A used one that returns after 10 seconds was copied, so the session ends.
   Sessions end after 7 idle days, and after 30 days in any case.
4. **The access token stays in memory** in the web app. Tabs renew it one at a time and follow each other's sign-in and
   sign-out.
5. **Passwords** are hashed with scrypt (N=65536, r=8, p=2), need 12 characters, and may not be common or the person's own
   name. No forced rotation or symbol rules. Five wrong attempts lock an address for one minute, doubling up to 15 minutes.
   Unknown addresses behave exactly the same.
6. **Visitors** need no token. They have the role `public`, and only routes marked `allowVisitors` answer them.
7. **Sign-in cannot be switched off in production.** `AUTH_DISABLED=true` is for development, and a missing `AUTH_SECRET`
   stops the server.

## Alternatives
- **Trust only the token, with a block list**: saves a lookup, but a role change would wait for expiry or need a second store.
- **Argon2id**: slightly better against GPUs, but needs a native dependency on Node 22. The stored hash names its settings, so
  a later change can rehash at sign-in.
- **A separate identity server** (Keycloak): one more critical service to run for small offices. OIDC sign-in remains possible.

## Consequences
- Tokens issued by other systems are no longer accepted, and the `regionIds` claim is gone. `user_region_scopes` decides alone.
- Older rows keep the identifier of the previous issuer; it is shown as it is when no account matches.
- Web and API must be on the same site (same registrable domain) for the cookie to work.
