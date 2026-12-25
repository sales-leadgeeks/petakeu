import { hostname } from 'node:os';

import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';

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
        '@opentelemetry/instrumentation-http': {
          ignoreIncomingRequestHook: (request) => /^\/(?:healthz?|live|ready|metrics)$/.test(request.url ?? ''),
        },
      }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}
