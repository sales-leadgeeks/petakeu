/** Takes out of a text from a browser what must not be in a log: addresses, keys and numbers of people. */
export function scrub(text: string, maxLength: number): string {
  return text
    .replace(/(\bhttps?:\/\/[^\s?#)"']+)[?#][^\s)"']*/gi, '$1')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/g, '[token]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[secret]')
    .replace(/\d[\d .-]{7,}\d/g, '[number]')
    .slice(0, maxLength);
}
