import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { register } from './metrics';
import './operational-metrics';

const ROOT = path.resolve(__dirname, '../../../..');
const read = (file: string) => readFileSync(path.join(ROOT, 'monitoring', file), 'utf8');

describe('monitoring', () => {
  const rules = read('prometheus-rules.yml');
  const dashboard = read('grafana/dashboards/petakeu.json');
  const known = new Set(register.getMetricsAsArray().flatMap(({ name }) => [name, `${name}_bucket`, `${name}_sum`, `${name}_count`]));
  const named = (text: string) => [...new Set(text.match(/\bpetakeu_[a-z0-9_]+/g))];

  it('asks only for metrics that the server has', () => {
    for (const [where, text] of Object.entries({ rules, dashboard })) {
      expect(named(text).length, where).toBeGreaterThan(5);
      expect(named(text).filter((name) => !known.has(name)), where).toEqual([]);
    }
  });

  it('links to runbooks that exist', () => {
    const links = [...rules.matchAll(/blob\/main\/(docs\/runbooks\/[^"\n]+)/g)].flatMap(([, file]) =>
      file.includes('{{') ? ['database', 'redis', 'storage'].map((dependency) => file.replace(/\{\{.*\}\}/, dependency)) : [file]);
    expect(links.length).toBeGreaterThan(5);
    expect(links.filter((file) => !existsSync(path.join(ROOT, file)))).toEqual([]);
  });
});
