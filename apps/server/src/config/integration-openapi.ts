import { z } from 'zod';

import { PERIOD_PATTERN } from '../utils/period';
import { figuresQuery, integrationPeriod, integrationRegion, integrationRevenue, integrationRevenueType, integrationTargets, type ApiPermission } from '../types/integration';

export const INTEGRATION_BASE = '/api/integration/v1';

const schemas = {
  Region: integrationRegion,
  RevenueType: integrationRevenueType,
  Period: integrationPeriod,
  Revenue: integrationRevenue,
  Targets: integrationTargets,
  Error: z.strictObject({ error: z.string().describe('Penjelasan untuk manusia'), details: z.unknown().optional() }),
};
type SchemaName = keyof typeof schemas;

/** The tests want exactly these fields. Readers must accept more: version 1 may still grow. */
function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    override: ({ jsonSchema: part }) => {
      if (part.additionalProperties === false) delete part.additionalProperties;
    },
  }) as Record<string, unknown>;
  return rest;
}

const ref = (name: SchemaName) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ 'application/json': { schema } });
const failure = (description: string) => ({ description, content: json(ref('Error')) });

const query = jsonSchema(figuresQuery) as { properties: Record<string, { description?: string }>; required?: string[] };
const FIGURES_PARAMETERS = Object.entries(query.properties).map(([name, { description, ...schema }]) => ({ name, in: 'query', required: query.required?.includes(name) ?? false, description, schema }));

interface Operation {
  id: string;
  summary: string;
  description?: string;
  answer: object;
  permission?: ApiPermission;
}

function get({ id, summary, description, answer, permission }: Operation) {
  const notes = [description, permission && `Membutuhkan izin \`${permission}\`.`].filter(Boolean).join('\n\n');
  return {
    get: {
      operationId: id,
      summary,
      ...(notes ? { description: notes } : {}),
      ...(permission ? { parameters: FIGURES_PARAMETERS } : {}),
      responses: {
        200: { description: 'Berhasil', content: json({ type: 'object', required: ['data'], properties: { data: answer } }) },
        ...(permission ? { 400: failure('Parameter salah'), 403: failure('Kunci tidak memiliki izin, atau wilayahnya di luar cakupan kunci') } : {}),
        401: failure('Kunci tidak ada, tidak dikenali, sudah dicabut, atau sudah berakhir'),
        429: { ...failure('Batas permintaan per menit terlampaui'), headers: { 'Retry-After': { description: 'Tunggu sekian detik', schema: { type: 'integer' } } } },
      },
    },
  };
}

const list = (name: SchemaName) => ({ type: 'array', items: ref(name) });

const webhookHeaders = [
  ['webhook-id', 'Tetap sama bila panggilan diulang. Abaikan yang sudah pernah diterima.'],
  ['webhook-timestamp', 'Detik sejak 1970. Tolak yang lebih tua dari lima menit.'],
  ['webhook-signature', '`v1,` diikuti HMAC-SHA256 dalam base64 atas `{webhook-id}.{webhook-timestamp}.{isi}`, dengan kunci yaitu bagian rahasia setelah `whsec_` yang didekode dari base64.'],
].map(([name, description]) => ({ name, in: 'header', required: true, description, schema: { type: 'string' } }));

function webhook({ id, summary, description, type, data }: { id: string; summary: string; description: string; type: string; data: object }) {
  return {
    post: {
      operationId: id,
      summary,
      description,
      security: [],
      parameters: webhookHeaders,
      requestBody: {
        required: true,
        content: json({ type: 'object', required: ['type', 'timestamp', 'data'], properties: { type: { const: type }, timestamp: { type: 'string', format: 'date-time' }, data } }),
      },
      responses: { '2XX': { description: 'Diterima' } },
    },
  };
}

/** The document that integrators work from. `docs/api/integration-v1.openapi.json` is a copy, so that every change of the contract shows in a review. */
export function integrationOpenApi() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'API Integrasi Petakeu',
      version: '1.0.0',
      description: [
        'Membaca angka penerimaan yang sudah dipublikasikan. Angka yang masih menunggu persetujuan tidak pernah muncul di sini.',
        'Kirim kunci API pada setiap permintaan: `Authorization: Bearer petakeu_…`. Admin Petakeu membuat dan mencabut kunci di halaman Integrasi.',
        '`null` berarti belum dilaporkan, `"0.00"` berarti dilaporkan nihil. Uang dikirim sebagai teks agar tidak ada pembulatan.',
        'Jawaban memuat `ETag`. Kirim kembali sebagai `If-None-Match` untuk mendapat 304 bila tidak ada yang berubah.',
        'Kolom baru dapat ditambahkan pada versi ini, jadi abaikan kolom yang tidak dikenali. Kolom yang berubah arti atau hilang hanya datang bersama versi baru.',
      ].join('\n\n'),
    },
    servers: [{ url: INTEGRATION_BASE }],
    security: [{ apiKey: [] }],
    paths: {
      '/regions': get({ id: 'listRegions', summary: 'Provinsi, kabupaten, dan kota', answer: list('Region') }),
      '/revenue-types': get({ id: 'listRevenueTypes', summary: 'Jenis penerimaan', answer: list('RevenueType') }),
      '/periods': get({ id: 'listPeriods', summary: 'Bulan yang memiliki angka', answer: list('Period') }),
      '/revenue': get({ id: 'readRevenue', summary: 'Penerimaan satu bulan menurut kabupaten/kota', description: 'Memuat setiap kabupaten/kota dalam cakupan kunci, juga yang belum melapor.', answer: ref('Revenue'), permission: 'revenue:read' }),
      '/targets': get({ id: 'readTargets', summary: 'Target satu bulan menurut kabupaten/kota', answer: ref('Targets'), permission: 'targets:read' }),
    },
    webhooks: {
      'period.published': webhook({
        id: 'periodPublished',
        summary: 'Angka baru dipublikasikan',
        description: 'Dikirim ke alamat webhook setelah admin mempublikasikan unggahan yang mengubah angka atau target. Isinya menyebut bulan dan wilayah yang berubah, bukan angkanya. Ambil angkanya lewat `/revenue`. Jawab dengan 2xx dalam 10 detik; selain itu panggilan diulang sampai sekitar satu hari. Panggilan dapat tiba dua kali atau tidak berurutan.',
        type: 'period.published',
        data: {
          type: 'object',
          required: ['periods', 'regionCodes'],
          properties: {
            periods: { type: 'array', items: { type: 'string', pattern: PERIOD_PATTERN.source }, examples: [['2026-09']] },
            regionCodes: { type: 'array', items: { type: 'string' }, description: 'Kode BPS kabupaten/kota yang berubah', examples: [['7371', '7372']] },
          },
        },
      }),
      ping: webhook({ id: 'ping', summary: 'Uji coba', description: 'Dikirim sekali saat admin menekan Uji di halaman Integrasi. Jawab dengan 2xx dan abaikan isinya.', type: 'ping', data: { type: 'object' } }),
    },
    components: {
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'Kunci API dari halaman Integrasi' } },
      schemas: Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, jsonSchema(schema)])),
    },
  };
}
