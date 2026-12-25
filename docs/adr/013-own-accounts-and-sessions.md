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
2. **A sign-in is a database row** (`user_sessions`). The access token lives 15 minutes and names that row; the server
   reads the row and the account on every request, so a changed role, a disabled account or a sign-out takes effect at once.
   This costs one primary-key lookup per request.
3. **The refresh token** is random, sits in an `HttpOnly`, `SameSite=Strict` cookie, is replaced each time it is used, and is stored only as a hash. Two holders of one token are found out when a used token returns after a
   minute, or when both use what they got in exchange for the same token; the session then ends for both. Sessions end after
   7 idle days, and after 30 days in any case. A password change ends them all and gives the browser in use a new one.
4. **The access token stays in memory** in the web app. Requests about the session run one at a time across tabs, and tabs
   follow each other's sign-in and sign-out. A request is never repeated under someone else's identity.
5. **Passwords** are hashed with scrypt (N=65536, r=8, p=2), need 12 characters, and may not be common or the person's own
   name. No forced rotation or symbol rules. Five wrong attempts lock an address for one minute, doubling up to 15 minutes.
   Unknown addresses behave exactly the same. Browsers that signed in to an address before share a count of their own (a signed
   device cookie, worthless once the password changes), so strangers cannot lock the owner out there. On a new browser they
   can, for up to 15 minutes at a time; a password reset lifts it.
6. **Links** for invitations and resets work once, only while the administrator who made them still is one, and stay out of
   logs: the secret follows `#`. Anyone may ask for a reset link, so an address gets at most one mail per 15 minutes, and
   asking never cancels a link that was sent.
7. **Other websites** cannot sign anyone in or out: `/api/auth` accepts only JSON from the app's own address. With https the
   cookies carry the `__Host-` prefix, so a neighbouring site of the same agency cannot plant one.
8. **A second factor** (codes from an authenticator app, RFC 6238) is optional for everyone, and compulsory for administrators
   when `REQUIRE_ADMIN_TWO_FACTOR=true`; their sessions without one then stop counting. The secret is encrypted with a key
   derived from `AUTH_SECRET`, and is stored only after the app has shown a correct code. Each code works once, five wrong ones
   lock and are reported to the owner, and ten recovery codes replace a lost phone. Connecting an app ends all other sessions,
   and afterwards only sessions that showed a code count. Without those, another admin resets it, or `create-admin
   --reset-two-factor` does for the last one.
9. **One identity provider** may be connected with OpenID Connect (authorization code, PKCE, state, nonce, through the
   certified `openid-client`). The provider returns people to `/login/sso` in the web app, which hands the answer to the API,
   so its tokens never reach the browser and Petakeu starts its own session of at most 12 hours. People are recognised by the
   provider's permanent id; an address connects to an existing account only when the provider vouches for it, and never to a
   second person. New people become `viewer` unless an open invitation or a mapped claim says otherwise. SAML providers connect
   through a broker. See [Single sign-on](../single-sign-on.md).
10. **Visitors** need no token. They have the role `public`, and only routes marked `allowVisitors` answer them.
11. **Sign-in cannot be switched off in production.** `AUTH_DISABLED=true` is for development, and a missing `AUTH_SECRET`
   stops the server.

## Alternatives
- **Trust only the token, with a block list**: saves a lookup, but a role change would wait for expiry or need a second store.
- **Argon2id**: slightly better against GPUs, but needs a native dependency on Node 22. The stored hash names its settings, so
  a later change can rehash at sign-in.
- **A separate identity server** (Keycloak): one more critical service to run for small offices. An existing one can be connected (9).

## Consequences
- Tokens issued by other systems are no longer accepted, and the `regionIds` claim is gone. `user_region_scopes` decides alone.
- Older rows keep the identifier of the previous issuer; it is shown as it is when no account matches.
- Web and API must be on the same site (same registrable domain) for the cookie to work.
