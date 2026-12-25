const ON = ['true', '1', 'yes', 'on'];
const OFF = ['', 'false', '0', 'no', 'off'];

/** Reads a switch. An unknown spelling is an error: silently "off" would be wrong for a security setting. */
export function envFlag(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env[name] ?? '').trim().toLowerCase();
  if (ON.includes(value)) return true;
  if (OFF.includes(value)) return false;
  throw new Error(`${name} must be true or false, not "${value}"`);
}
