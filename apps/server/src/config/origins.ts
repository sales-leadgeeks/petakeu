import { loadEnv } from './env';

/**
 * Addresses whose pages may use the API with the visitor's session: the web app,
 * and any in `CORS_ORIGIN` (separated by commas). `*` is not possible there.
 */
export function allowedOrigins(): string[] {
  const extra = (process.env.CORS_ORIGIN ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  return [loadEnv().appPublicUrl, ...extra].map((address) => {
    if (!URL.canParse(address)) throw new Error(`CORS_ORIGIN: "${address}" is not an address such as https://petakeu.example.go.id`);
    return new URL(address).origin;
  });
}
