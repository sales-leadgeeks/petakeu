/** No name of a file or function is longer. */
const LONGEST_WORD = 300;

/**
 * Takes out of a text from a browser what must not be in a log: addresses, keys
 * and numbers of people. Anyone may send it, so it is cut before the patterns
 * run: some of them look at a word once for each letter in it, and with tens of
 * thousands of letters that would keep everybody else waiting.
 */
export function scrub(text: string, maxLength: number): string {
  return text
    .slice(0, 2 * maxLength)
    .split(/(\s)/)
    .map((word) => (word.length > LONGEST_WORD ? '[long]' : word))
    .join('')
    .replace(/(\bhttps?:\/\/[^\s?#)"']+)[?#][^\s)"']*/gi, '$1')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/g, '[token]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[secret]')
    .replace(/\d[\d .-]{7,40}\d/g, '[number]')
    .slice(0, maxLength);
}
