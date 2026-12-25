import './config/load-environment';
import './utils/start-tracing';

import { assertAuthConfig, assertProductionConfig, loadEnv } from './config/env';
import { isProcessRole, startProcess } from './process';
import { logger } from './utils/logger';

/** `node dist/index.js [all|api|worker|migrate]` */
const role = process.argv[2] ?? 'all';

async function main(): Promise<void> {
  if (!isProcessRole(role)) throw new Error(`Unknown role "${role}". Use all, api, worker or migrate`);
  const env = loadEnv();
  assertAuthConfig(env);
  assertProductionConfig(env);
  await startProcess(role, env);
}

main().catch((err: unknown) => {
  logger.fatal({ err }, '[petakeu] Could not start');
  // The log is written in the background.
  logger.flush(() => process.exit(1));
});
