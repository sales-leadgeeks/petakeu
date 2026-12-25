import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeIntegrationClients, probeIntegrationInfrastructure } from '../test-utils/integration';
import { schemaDocument } from '../test-utils/schema-document';

import type { IntegrationGate } from '../test-utils/integration';

const DOCS = path.resolve(__dirname, '../../../../docs');
const FILE = path.join(DOCS, 'database-schema.md');

let gate: IntegrationGate = { available: false, reason: 'infrastructure probe has not run' };

describe('the documents about the database', () => {
  beforeAll(async () => { gate = await probeIntegrationInfrastructure(); });
  afterAll(closeIntegrationClients);

  it('list its tables, columns and rules as they are', async ({ skip }) => {
    if (!gate.available) skip(gate.reason);
    const written = await schemaDocument();
    if (process.env.UPDATE_SCHEMA_DOC === '1') writeFileSync(FILE, written);
    expect(readFileSync(FILE, 'utf8'), 'write it again: UPDATE_SCHEMA_DOC=1 pnpm test:integration').toBe(written);
  });

  it('explain every table and every migration', () => {
    const explained = readFileSync(path.join(DOCS, 'data-model.md'), 'utf8');
    const tables = [...readFileSync(FILE, 'utf8').matchAll(/^## (\w+)$/gm)].map(([, name]) => name);
    const migrations = readdirSync(path.resolve(__dirname, '../../migrations')).map((file) => file.slice(0, 3));
    expect(tables.length).toBeGreaterThan(40);
    expect(tables.filter((name) => !explained.includes(`\`${name}\``))).toEqual([]);
    expect(migrations.filter((number) => !new RegExp(`^\\| ${number} \\|`, 'm').test(explained))).toEqual([]);
  });
});
