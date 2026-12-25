# Single sign-on

People can sign in to Petakeu with the account of their agency, through one OpenID Connect provider such as Keycloak,
Microsoft Entra ID, Google Workspace or a government SSO. Passwords in Petakeu keep working next to it.

## Connect a provider

1. Register a confidential web client ("authorization code") at the provider with this return address:

   ```text
   https://<address of Petakeu>/login/sso
   ```

2. Set the variables below on the API and restart it. The server refuses to start with an incomplete setup.
3. Open the sign-in page: it shows "Masuk dengan …".

| Variable | Needed | Default | Meaning |
|---|---|---|---|
| `OIDC_ISSUER_URL` | Yes | — | The provider's issuer, for example `https://sso.example.go.id/realms/pemprov`. Must be `https` in production |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Yes | — | From the registration |
| `OIDC_ALLOWED_DOMAINS` | Yes | — | E-mail domains that may join, separated by commas. `*` allows all, which is safe only when the provider holds nobody else |
| `OIDC_LABEL` | No | `akun instansi` | Name on the button |
| `OIDC_SCOPES` | No | `openid email profile` | Add what your claims need |
| `OIDC_DEFAULT_ROLE` | No | `none` | For people without a mapped role or an invitation. `none` refuses them; `viewer` lets everyone at the agency see all figures, also unpublished ones |
| `OIDC_ROLE_CLAIM` | No | — | Claim with groups or roles. A dot goes one level deeper: `realm_access.roles` |
| `OIDC_ROLE_MAP` | With the claim | — | JSON from claim value to role: `{"petakeu-admin":"admin","petakeu-operator":"operator"}` |
| `OIDC_REGION_CLAIM` | No | — | Claim with BPS codes of provinces or kabupaten/kota (`3273` or `32.73`), or `*` for all regions |
| `OIDC_TRUST_EMAIL` | No | `false` | `true` when the provider checks addresses but does not send `email_verified`, as Entra ID does |
| `OIDC_TRUST_SECOND_FACTOR` | No | `false` | `true` when the provider always asks for a second factor. Otherwise Petakeu looks for `mfa` in the `amr` claim |
| `OIDC_SESSION_HOURS` | No | `12` | After this long people go through the provider again |
| `OIDC_ALLOW_PASSWORDS` | No | `false` | `true` lets people who have come through the provider also use a Petakeu password |

## What happens at sign-in

- Someone new gets an account with the role and regions of an open invitation for the address. With `OIDC_ROLE_CLAIM` the claims alone
  give the role. Whoever has none is refused, unless `OIDC_DEFAULT_ROLE=viewer`.
- Someone with a Petakeu account keeps it, when the provider vouches for the same address. The owner gets an e-mail about it.
- Afterwards the person is recognised by the provider's permanent id, not by the address. When an address passes to a new
  colleague, Petakeu refuses the new person until an administrator changes the address of the old account.
- With `OIDC_ROLE_CLAIM` or `OIDC_REGION_CLAIM`, the provider decides at every sign-in, and changes on the users page last only
  until the next one. Petakeu never gives up its last administrator this way.
- Someone whose region claim is missing or unknown is refused, because an account without regions may work on all of them.
- From then on the provider is the only way in. Sessions that began with a password end, and a Petakeu password of that account is
  refused. Keep one administrator who never signs in through the provider, for the day on which it does not answer. If there is none,
  the command `create-admin` with the address of one takes the connection away and prints a link for a password. The same helps when a
  group was renamed at the provider, and several administrators at once are refused for having no role.
- Disabling someone at the provider ends their access when the session does, at most `OIDC_SESSION_HOURS` later. To end it at
  once, disable the account on the users page.
- An authenticator app connected in Petakeu, and `REQUIRE_ADMIN_TWO_FACTOR`, still apply unless the provider showed a second
  factor.

## Providers that speak only SAML

Petakeu does not speak SAML. Put a broker in between, for example Keycloak:

1. In a Keycloak realm, add the agency's SAML provider under *Identity providers*, and import its metadata.
2. Map the attributes for e-mail, name, groups and region to user attributes.
3. Add a client for Petakeu as described above, with mappers that put these attributes in the ID token.
4. Point `OIDC_ISSUER_URL` at that realm.

## Tested with

`apps/server/src/integration/oidc.integration.test.ts` and `apps/web/e2e-fullstack/sso.spec.ts` run against a real local
provider (`oidc-provider`) in CI. Connecting your own provider needs a test in your environment.
