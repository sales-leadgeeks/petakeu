import http from 'node:http';

import type { AddressInfo } from 'node:net';

/**
 * A real OpenID Connect provider for tests, with a sign-in page that believes
 * whoever types their account name. Never part of a running installation.
 */

export interface ProviderPerson {
  email?: string;
  email_verified?: boolean;
  name?: string;
  /** Shown a second factor at the provider. */
  mfa?: boolean;
  [claim: string]: unknown;
}

export interface TestProvider {
  issuer: string;
  people: Map<string, ProviderPerson>;
  close(): Promise<void>;
}

export const OIDC_CLIENT = { id: 'petakeu', secret: 'rahasia-klien-untuk-uji' };

const readForm = async (req: http.IncomingMessage) => {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return new URLSearchParams(body);
};

export async function startOidcProvider(
  redirectUris: string[],
  people: Map<string, ProviderPerson>,
  port = 0,
): Promise<TestProvider> {
  const { default: Provider } = await import('oidc-provider');
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  // Not 127.0.0.1, where the web app runs in tests: to browsers this is another site, as in real life.
  const issuer = `http://localhost:${(server.address() as AddressInfo).port}`;

  const provider = new Provider(issuer, {
    clients: [{ client_id: OIDC_CLIENT.id, client_secret: OIDC_CLIENT.secret, redirect_uris: redirectUris, grant_types: ['authorization_code'], response_types: ['code'] }],
    pkce: { required: () => true },
    cookies: { keys: ['hanya-untuk-uji'] },
    claims: { openid: ['sub', 'amr', 'groups', 'wilayah'], email: ['email', 'email_verified'], profile: ['name'] },
    findAccount: (_ctx: unknown, id: string) => (people.has(id) ? { accountId: id, claims: () => ({ sub: id, ...people.get(id) }) } : undefined),
    features: { devInteractions: { enabled: false } },
    interactions: { url: (_ctx: unknown, interaction: { uid: string }) => `/masuk/${interaction.uid}` },
    // The agency has already agreed for its staff.
    loadExistingGrant: async (ctx: { oidc: { client: { clientId: string }; session: { accountId: string }; provider: { Grant: new (options: object) => { addOIDCScope(scope: string): void; save(): Promise<string> } } } }) => {
      const grant = new ctx.oidc.provider.Grant({ clientId: ctx.oidc.client.clientId, accountId: ctx.oidc.session.accountId });
      grant.addOIDCScope('openid email profile');
      await grant.save();
      return grant;
    },
  });

  const callback = provider.callback();
  server.on('request', (req, res) => {
    if (!req.url?.startsWith('/masuk/')) return callback(req, res);
    if (req.method !== 'POST') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(`<!doctype html><html lang="id"><title>SSO uji</title><h1>SSO uji</h1>
        <form method="post"><label>Akun <input name="akun" required></label> <button>Lanjut</button></form>
        <form method="post"><button name="batal" value="1">Batal</button></form></html>`);
      return undefined;
    }
    void readForm(req).then((form) => {
      const account = form.get('akun') ?? '';
      const result = form.get('batal') || !people.has(account)
        ? { error: 'access_denied', error_description: 'Dibatalkan' }
        : { login: { accountId: account, amr: people.get(account)?.mfa ? ['pwd', 'mfa'] : ['pwd'] } };
      return provider.interactionFinished(req, res, result);
    });
    return undefined;
  });

  return {
    issuer,
    people,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
