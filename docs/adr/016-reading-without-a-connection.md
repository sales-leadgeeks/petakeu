# ADR-016: Reading Without a Connection

## Status
Accepted (2026-12-25)

## Context
Officials open Petakeu in meetings and in places with a poor connection. They want to see again what they saw before. The
figures are confidential until they are published, many computers are shared, and accounts can be limited to some regions.

## Decision
1. **The app itself** is kept by a small service worker (`apps/web/src/sw.js`, filled in at build time with the names of all
   files). Pages come from the network when there is one, so a new release is seen at the next visit. Files of an older
   release stay until no tab uses them any more, so an open tab does not break after a deployment.
2. **The figures** are kept by the API client (`lib/kept-data.ts`), not by the worker: the last 80 answers about figures and
   regions, in a store that belongs to one person. Accounts, uploads, report files and the audit trail are never kept.
3. **They are only used** when the server cannot be reached, and then a bar on every page says from when they are.
4. **They are removed** when that person signs out, when the server ends the session, when someone else signs in, after a
   week without contact, and with a new release. Signing out works without a connection too: the device is cleared at once,
   and the server is told before the session cookie is used again.
5. **Without a connection nobody signs in.** The last person on the device reads on under their name; nothing can be sent.

## Consequences
- Whoever can open the browser profile of someone who did not sign out sees their last figures for up to a week. That was
  true of an open tab before. The guides tell people on shared computers to sign out.
- The app can be installed from the browser on a computer or a phone.

## Alternatives
- **Workbox** or a plugin around it: the worker has forty lines, and none of the rules above would come with it.
- **Keeping answers in the service worker**: it does not know who is signed in, which is what matters here.
