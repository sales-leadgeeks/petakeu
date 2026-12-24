import { startOidcProvider } from './oidc-provider';

/**
 * Runs the test provider for the full-stack journey:
 *   node dist/test-utils/oidc-provider-cli.js <port> <redirect uri> <people as JSON>
 */
const [port, redirectUri, people] = process.argv.slice(2);

startOidcProvider([redirectUri], new Map(Object.entries(JSON.parse(people))), Number(port)).catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
