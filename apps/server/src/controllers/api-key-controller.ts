import { createApiKey, listApiKeys, revokeApiKey } from '../services/api-key-service';
import { AppError } from '../utils/app-error';
import { asyncHandler } from '../utils/async-handler';
import { auditRequest } from '../utils/audit-request';
import { parseBody } from '../utils/parse-body';
import { requestParam } from '../utils/request-param';
import { uuidParam } from '../utils/revenue-request';
import { createApiKeySchema } from '../validators/integration';

const list = asyncHandler(async (_req, res) => {
  res.json({ data: await listApiKeys() });
});

const create = asyncHandler(async (req, res) => {
  const input = parseBody(createApiKeySchema, req.body);
  const created = await createApiKey(input, req.user!.sub);
  // The key itself is a secret, so it is left out of the audit trail.
  await auditRequest(req, { event: 'api_key.create', action: 'create', resource: 'api_keys', resource_id: created.apiKey.id, details: { ...input } });
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({ data: created });
});

const revoke = asyncHandler(async (req, res) => {
  const id = uuidParam(requestParam(req, 'id'), 'ID kunci tidak valid');
  const name = await revokeApiKey(id, req.user!.sub);
  if (name === null) throw new AppError('Kunci API tidak ditemukan atau sudah dicabut', 404);
  await auditRequest(req, { event: 'api_key.revoke', action: 'revoke', resource: 'api_keys', resource_id: id, details: { name } });
  res.status(204).end();
});

export const apiKeyController = { list, create, revoke };
