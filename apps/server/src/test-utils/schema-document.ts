import { getPgPool } from '../db/postgres';

/** Tables and views that PostGIS brings. */
const FOREIGN = ['spatial_ref_sys', 'geography_columns', 'geometry_columns'];

interface Relation { oid: number; name: string; kind: 'r' | 'v' | 'm' }
interface Column { oid: number; name: string; type: string; required: boolean; default: string | null }
interface Named { oid: number; name: string; definition: string }

const query = async <Row>(text: string) => (await getPgPool().query(text)).rows as Row[];
const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|');
const list = (title: string, items: string[]) => (items.length ? `\n${title}\n\n${items.map((item) => `- ${item}\n`).join('')}` : '');

/** Every table and view of the database in Markdown, always in the same order: `docs/database-schema.md`. */
export async function schemaDocument(): Promise<string> {
  const relations = (await query<Relation>(
    "SELECT oid::int, relname AS name, relkind AS kind FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v', 'm') ORDER BY relname COLLATE \"C\"",
  )).filter(({ name }) => !FOREIGN.includes(name));
  const columns = await query<Column>(
    `SELECT a.attrelid::int AS oid, a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS required, pg_get_expr(d.adbin, d.adrelid) AS default
       FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attrelid, a.attnum`,
  );
  const constraints = await query<Named & { kind: string; column: string | null }>(
    `SELECT conrelid::int AS oid, conname AS name, contype AS kind, pg_get_constraintdef(oid) AS definition,
            CASE WHEN cardinality(conkey) = 1 THEN (SELECT attname FROM pg_attribute WHERE attrelid = conrelid AND attnum = conkey[1]) END AS column
       FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype IN ('p', 'f', 'u', 'c', 'x') ORDER BY conname COLLATE "C"`,
  );
  const indexes = await query<Named>(
    `SELECT indrelid::int AS oid, c.relname AS name, pg_get_indexdef(indexrelid) AS definition
       FROM pg_index i JOIN pg_class c ON c.oid = indexrelid WHERE NOT EXISTS (SELECT FROM pg_constraint WHERE conindid = indexrelid AND contype IN ('p', 'u', 'x')) ORDER BY c.relname COLLATE "C"`,
  );
  const triggers = await query<Named>(
    `SELECT tgrelid::int AS oid, tgname AS name, proname AS definition
       FROM pg_trigger JOIN pg_proc p ON p.oid = tgfoid WHERE NOT tgisinternal ORDER BY tgname COLLATE "C"`,
  );

  const sections = relations.map(({ oid, name, kind }) => {
    const own = <T extends { oid: number }>(items: T[]) => items.filter((item) => item.oid === oid);
    const about = (column: string) => own(constraints)
      .filter((constraint) => constraint.column === column && 'pfu'.includes(constraint.kind))
      .map((constraint) => (constraint.kind === 'f' ? constraint.definition.replace(/^FOREIGN KEY \(\w+\) REFERENCES /, '→ ') : { p: 'primary key', u: 'unique' }[constraint.kind]));
    const table = own(columns).map((column) =>
      kind === 'r'
        ? `| \`${column.name}\` | ${cell(column.type)} | ${column.required ? '' : 'yes'} | ${column.default ? `\`${cell(column.default)}\`` : ''} | ${cell(about(column.name).join(', '))} |\n`
        : `| \`${column.name}\` | ${cell(column.type)} |\n`,
    );
    const rules = own(constraints).filter((constraint) => 'cx'.includes(constraint.kind) || !constraint.column);
    return `## ${name}\n\n${{ r: '', v: 'View.\n\n', m: 'Materialized view.\n\n' }[kind]}${
      kind === 'r' ? '| Column | Type | Null | Default | |\n| --- | --- | --- | --- | --- |\n' : '| Column | Type |\n| --- | --- |\n'}${table.join('')}${
      list('Rules:', rules.map((rule) => `\`${cell(rule.definition).replaceAll('\\|', '|')}\``))}${
      list('Indexes:', own(indexes).map((index) => `\`${index.name}\`: \`${index.definition.replace(/^CREATE (UNIQUE )?INDEX \S+ ON \S+ USING /, '$1')}\``))}${
      list('Triggers:', own(triggers).map((trigger) => `\`${trigger.name}\` runs \`${trigger.definition}()\``))}`;
  });
  return `# Database Schema

Every table, view and rule, written from a migrated database. What they mean is in [Data model](data-model.md). Do not edit this page: after a
new migration, \`UPDATE_SCHEMA_DOC=1\` with \`database-schema.integration.test.ts\` writes it again, and CI fails until that is done.

${sections.join('\n')}`;
}
