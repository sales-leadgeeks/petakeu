import { hostname } from 'node:os';

import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';

/** Old and new names of the same things. */
const ABOUT_VISITORS = ['client.address', 'client.port', 'network.peer.address', 'network.peer.port', 'net.peer.ip', 'net.peer.port', 'http.client_ip', 'user_agent.original', 'http.user_agent'];

/**
 * Traces of requests, queries and jobs, sent to OTEL_EXPORTER_OTLP_ENDPOINT.
 * Loaded by `start-tracing` before anything it watches, the logger included, so
 * it uses none of our own modules.
 */
export function startTracing(): () => Promise<void> {
  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [SemanticResourceAttributes.SERVICE_NAME]: `petakeu-${process.argv[2] ?? 'all'}`,
      [SemanticResourceAttributes.SERVICE_NAMESPACE]: 'petakeu',
      [SemanticResourceAttributes.SERVICE_VERSION]: process.env.PETAKEU_VERSION ?? 'unknown',
      [SemanticResourceAttributes.SERVICE_INSTANCE_ID]: hostname(),
      [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: process.env.NODE_ENV ?? 'development',
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        // BullMQ asks Redis several times a second whether there is work.
        '@opentelemetry/instrumentation-ioredis': { enabled: false },
        // The keys of the request limits are addresses of visitors.
        '@opentelemetry/instrumentation-redis': { dbStatementSerializer: (command) => command },
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (request) => /^\/(?:healthz?|live|ready|metrics)$/.test(request.url ?? ''),
          // Who the visitor was is nobody's business here, as in the log.
          requestHook: (span) => ABOUT_VISITORS.forEach((name) => span.setAttribute(name, '-')),
        },
      }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}
