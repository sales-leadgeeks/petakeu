/**
 * `WEBHOOK_PRIVATE_HOSTS`: names or addresses inside the agency's own network
 * that webhooks may call, separated by commas. Everything else must be a public
 * address with HTTPS, so that a webhook cannot be aimed at the database or at
 * the metadata service of a cloud.
 */
export function webhookPrivateHosts(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  const hosts = (env.WEBHOOK_PRIVATE_HOSTS ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  const wrong = hosts.find((host) => !/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(host));
  if (wrong) throw new Error(`WEBHOOK_PRIVATE_HOSTS must list host names without protocol, port or path. Not one: ${wrong}`);
  return new Set(hosts);
}
