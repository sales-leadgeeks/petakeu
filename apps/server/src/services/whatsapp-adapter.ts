/**
 * WhatsApp Business (Cloud API), prepared but switched off: nothing calls it.
 * docs/notifications.md says what has to exist before it can be used.
 */
export interface WhatsAppConfig {
  phoneNumberId: string;
  accessToken: string;
  /** An approved template in Indonesian whose text has two gaps: the title and the link. */
  template: string;
  baseUrl?: string;
}

/** Digits with the country code, as WhatsApp wants them; null for anything that is no Indonesian mobile number. */
export function whatsAppNumber(input: string): string | null {
  const digits = input.replace(/[\s().-]/g, '').replace(/^\+?62/, '').replace(/^0/, '');
  return /^8\d{7,11}$/.test(digits) ? `62${digits}` : null;
}

/** `refused` is final. `later`: the service is busy or away. Only a title and a link are sent, never figures. */
export async function sendWhatsApp(config: WhatsAppConfig, to: string, title: string, link: string): Promise<'sent' | 'refused' | 'later'> {
  const text = (value: string) => ({ type: 'text', text: value.replace(/\s+/g, ' ').trim() });
  try {
    const response = await fetch(`${config.baseUrl ?? 'https://graph.facebook.com/v23.0'}/${encodeURIComponent(config.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp', to, type: 'template',
        template: { name: config.template, language: { code: 'id' }, components: [{ type: 'body', parameters: [text(title), text(link)] }] },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return 'sent';
    // A wrong token or a limit concerns every message, not this one.
    return [401, 403, 408, 429].includes(response.status) || response.status >= 500 ? 'later' : 'refused';
  } catch {
    return 'later';
  }
}
