import { getPgPool } from '../db/postgres';
import { AppError } from '../utils/app-error';
import { isUniqueViolation } from '../utils/pg-errors';
import { REPORT_SECTION_TYPES } from '../types/report-template';

import type {
  ReportSection,
  ReportSectionType,
  ReportTemplate,
  ReportTemplateBranding,
  ReportTemplateInput,
  ReportTemplateSummary,
} from '../types/report-template';

/**
 * Report templates are a shared library (not per user). Who may read or write is decided by the
 * route middleware; `created_by` / `updated_by` only record the actor.
 */

interface ReportTemplateRow {
  id: string;
  name: string;
  description: string | null;
  layout_config: unknown;
  branding_config: unknown;
  is_default: boolean;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

const REPORT_TEMPLATE_LIST_LIMIT = 200;

const RETURNING_COLUMNS = `
  id::text AS id, name, description, layout_config, branding_config, is_default, created_by, created_at, updated_at
`;

const TEXT_FIELDS = ['documentTitle', 'instansiName', 'address', 'logo', 'footer', 'city', 'pejabatJabatan', 'pejabatName', 'pejabatNIP'] as const satisfies ReadonlyArray<keyof ReportTemplateBranding>;

const SECTION_TYPES = new Set<string>(REPORT_SECTION_TYPES);

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mapLayout(value: unknown): ReportSection[] {
  const parsed = parseJson(value);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((entry): ReportSection[] => {
    if (!isRecord(entry)) return [];
    const { id, type, title, text } = entry;
    if (typeof id !== 'string' || typeof type !== 'string' || typeof title !== 'string' || !SECTION_TYPES.has(type)) return [];
    return [{ id, type: type as ReportSectionType, title, ...(type === 'custom-text' ? { text: typeof text === 'string' ? text : '' } : {}) }];
  });
}

/** Fields that a template from an earlier version lacks are empty. */
function mapBranding(value: unknown): ReportTemplateBranding {
  const parsed = parseJson(value);
  const stored = isRecord(parsed) ? parsed : {};
  const texts = TEXT_FIELDS.map((field) => [field, typeof stored[field] === 'string' ? stored[field] : '']);
  return { ...(Object.fromEntries(texts) as Record<(typeof TEXT_FIELDS)[number], string>), includeAnnexes: stored.includeAnnexes === true };
}

function mapReportTemplate(row: ReportTemplateRow): ReportTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    layout: mapLayout(row.layout_config),
    branding: mapBranding(row.branding_config),
    isDefault: Boolean(row.is_default),
    createdBy: row.created_by ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function duplicateError(): AppError {
  return new AppError(
    'Nama templat sudah digunakan (huruf besar/kecil tidak dibedakan, mis. "Laporan" dan "laporan")',
    409,
    { code: 'REPORT_TEMPLATE_DUPLICATE' },
  );
}

function notFound(): AppError {
  return new AppError('Templat tidak ditemukan', 404);
}

/** The whole shared library, most recently updated first. */
export async function listReportTemplates(limit = REPORT_TEMPLATE_LIST_LIMIT): Promise<ReportTemplateSummary[]> {
  const { rows } = await getPgPool().query<Omit<ReportTemplateSummary, 'updatedAt'> & { updatedAt: Date }>(
    `
      SELECT id::text, name, description, is_default AS "isDefault", updated_at AS "updatedAt"
      FROM report_templates
      ORDER BY updated_at DESC, name ASC
      LIMIT $1::int
    `,
    [limit],
  );
  return rows.map((row) => ({ ...row, updatedAt: new Date(row.updatedAt).toISOString() }));
}

export async function getReportTemplate(id: string): Promise<ReportTemplate> {
  const result = await getPgPool().query<ReportTemplateRow>(
    `SELECT ${RETURNING_COLUMNS} FROM report_templates WHERE id = $1::uuid`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return mapReportTemplate(row);
}

/** Create a template; a case-insensitive duplicate name answers 409. */
export async function createReportTemplate(userSub: string, input: ReportTemplateInput): Promise<ReportTemplate> {
  try {
    const result = await getPgPool().query<ReportTemplateRow>(
      `
        INSERT INTO report_templates (name, description, layout_config, branding_config, created_by, updated_by)
        VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $5)
        RETURNING ${RETURNING_COLUMNS}
      `,
      [input.name, input.description, JSON.stringify(input.layout), JSON.stringify(input.branding), userSub],
    );
    return mapReportTemplate(result.rows[0]);
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateError();
    throw error;
  }
}

/** Replace a template's editable fields; unknown id answers 404, duplicate name 409. */
export async function updateReportTemplate(
  userSub: string,
  id: string,
  input: ReportTemplateInput,
): Promise<ReportTemplate> {
  let row: ReportTemplateRow | undefined;
  try {
    const result = await getPgPool().query<ReportTemplateRow>(
      `
        UPDATE report_templates
        SET name = $2, description = $3, layout_config = $4::jsonb, branding_config = $5::jsonb,
            updated_by = $6, updated_at = NOW()
        WHERE id = $1::uuid
        RETURNING ${RETURNING_COLUMNS}
      `,
      [id, input.name, input.description, JSON.stringify(input.layout), JSON.stringify(input.branding), userSub],
    );
    row = result.rows[0];
  } catch (error) {
    if (isUniqueViolation(error)) throw duplicateError();
    throw error;
  }
  if (!row) throw notFound();
  return mapReportTemplate(row);
}

export async function deleteReportTemplate(id: string): Promise<void> {
  const result = await getPgPool().query(`DELETE FROM report_templates WHERE id = $1::uuid`, [id]);
  if ((result.rowCount ?? 0) === 0) throw notFound();
}

export const reportTemplateService = {
  listReportTemplates,
  getReportTemplate,
  createReportTemplate,
  updateReportTemplate,
  deleteReportTemplate,
};
