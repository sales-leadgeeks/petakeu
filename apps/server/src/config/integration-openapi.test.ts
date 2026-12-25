import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { Validator } from '@seriousme/openapi-schema-validator';
import { describe, expect, it } from 'vitest';

import { integrationRouter } from '../routes/v1/integration';

import { integrationOpenApi } from './integration-openapi';

const COPY = path.resolve(__dirname, '../../../../docs/api/integration-v1.openapi.json');

describe('the OpenAPI document of the integration API', () => {
  const document = JSON.parse(JSON.stringify(integrationOpenApi())) as ReturnType<typeof integrationOpenApi>;

  it('is valid, references included', async () => {
    const validator = new Validator();
    // It writes into what it is given.
    const result = await validator.validate(structuredClone(document));
    expect(result.errors ?? []).toEqual([]);
    expect(result.valid).toBe(true);
    expect(() => validator.resolveRefs()).not.toThrow();
  });

  it('describes every address, and no other', () => {
    const routes = (integrationRouter.stack as unknown as Array<{ route?: { path: string; methods: Record<string, boolean> } }>).flatMap(({ route }) => (route ? [route] : []));
    expect(routes.every((route) => Object.keys(route.methods).join() === 'get')).toBe(true);
    expect(routes.map((route) => route.path).filter((route) => route !== '/openapi.json').sort()).toEqual(Object.keys(document.paths).sort());
  });

  /** A change here is a change for systems of others. `UPDATE_OPENAPI=1 pnpm test` writes the copy. */
  it('is the same as the copy in docs/api', () => {
    if (process.env.UPDATE_OPENAPI === '1') writeFileSync(COPY, `${JSON.stringify(document, null, 2)}\n`);
    expect(document).toEqual(JSON.parse(readFileSync(COPY, 'utf8')));
  });
});
