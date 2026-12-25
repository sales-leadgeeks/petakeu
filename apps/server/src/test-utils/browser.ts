export const PASSWORD = 'kuda batu tangga';

export interface Answer {
  status: number;
  body: { data?: Record<string, unknown> & { accessToken?: string }; error?: string; details?: { code?: string } };
  headers: Headers;
}

/** Acts like the web app: keeps the refresh cookie and the access token. */
export class Browser {
  cookie = '';
  /** Long-lived proofs of earlier sign-ins from this browser, one per address. */
  devices = new Map<string, string>();
  accessToken = '';

  constructor(private readonly baseUrl: string, private readonly headers: Record<string, string> = {}) {}

  async send(method: string, path: string, body?: unknown, token = this.accessToken): Promise<Answer> {
    const response = await fetch(`${this.baseUrl}/api${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(this.cookie || this.devices.size ? { cookie: [this.cookie, ...this.devices.values()].filter(Boolean).join('; ') } : {}),
        ...this.headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const cookies = response.headers.getSetCookie();
    const set = cookies.find((cookie) => cookie.startsWith('petakeu_refresh='));
    for (const cookie of cookies.filter((item) => item.startsWith('petakeu_device_'))) {
      this.devices.set(cookie.slice(0, cookie.indexOf('=')), cookie.split(';')[0]);
    }
    if (set) this.cookie = set.startsWith('petakeu_refresh=;') ? '' : set.split(';')[0];
    const text = await response.text();
    const answer = { status: response.status, body: text ? JSON.parse(text) : {}, headers: response.headers };
    if (answer.body.data?.accessToken) this.accessToken = answer.body.data.accessToken;
    return answer;
  }

  login(email: string, password = PASSWORD) {
    return this.send('POST', '/auth/login', { email, password }, '');
  }

  refresh() {
    return this.send('POST', '/auth/refresh', undefined, '');
  }
}

export const tokenIn = (link: string) => new URL(link).hash.replace('#token=', '');

/** Turns an invitation link into a signed-in account. */
export async function acceptLink(baseUrl: string, link: string, name: string): Promise<{ browser: Browser; id: string }> {
  const browser = new Browser(baseUrl);
  const accepted = await browser.send('POST', '/auth/accept-invite', { token: tokenIn(link), name, password: PASSWORD });
  if (accepted.status !== 201) throw new Error(`Invitation refused: ${JSON.stringify(accepted.body)}`);
  return { browser, id: (accepted.body.data?.user as { id: string }).id };
}
