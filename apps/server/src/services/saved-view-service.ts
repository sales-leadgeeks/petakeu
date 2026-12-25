import { getPgPool } from '../db/postgres';
import { inTransaction } from '../db/transaction';
import { AppError } from '../utils/app-error';
import { isUniqueViolation } from '../utils/pg-errors';
import { savedViewParams } from '../validators/saved-view';

import { getUserScope } from './scope-service';

import type { ScopeActor } from '../types/approval';
import type { Queryable } from '../types/database';
import type { SavedView, SavedViewChange, SavedViewInput, SavedViewPage, SavedViewParams, SavedViewVisibility } from '../types/saved-view';

interface SavedViewRow {
  id: string;
  user_sub: string;
  owner_name: string | null;
  page: SavedViewPage;
  name: string;
  params: SavedViewParams;
  visibility: SavedViewVisibility;
  created_at: Date;
  updated_at: Date;
}

const LIST_LIMIT = 500;
const COLUMNS = 'v.id::text, v.user_sub, u.name AS owner_name, v.page, v.name, v.params, v.visibility, v.created_at, v.updated_at';

/**
 * $1 the reader, $2 the regions the reader may see (NULL: all). A shared view
 * that names a region outside those is not shown, because its name and filters
 * say something about that region.
 */
const VISIBLE = `(
  v.user_sub = $1
  OR (v.visibility = 'team' AND ($2::text[] IS NULL OR (
    string_to_array(NULLIF(v.params->>'prov', ''), ',') <@ $2::text[] IS NOT FALSE
    AND (v.params->>'parent' IS NULL OR v.params->>'parent' = ANY($2::text[]))
    AND (v.params->>'region' IS NULL OR (SELECT bool_and(r.id::text = ANY($2::text[])) FROM regions r WHERE r.name = v.params->>'region'))
  )))
)`;

const present = (row: SavedViewRow, actor: ScopeActor): SavedView => ({
  id: row.id, page: row.page, name: row.name, params: row.params, visibility: row.visibility,
  owner: { id: row.user_sub, name: row.owner_name },
  editable: row.user_sub === actor.id || (actor.role === 'admin' && row.visibility === 'team'),
  createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
});

async function readerValues(actor: ScopeActor, db?: Queryable): Promise<[string, string[] | null]> {
  const scope = await getUserScope(actor, db);
  return [actor.id, scope.unrestricted ? null : scope.regionIds];
}

/** The reader's own views and the ones shared with the team. */
export async function listSavedViews(actor: ScopeActor, page?: SavedViewPage): Promise<SavedView[]> {
  const { rows } = await getPgPool().query<SavedViewRow>(
    `SELECT ${COLUMNS} FROM saved_views v LEFT JOIN users u ON u.id::text = v.user_sub
      WHERE ${VISIBLE} AND ($3::text IS NULL OR v.page = $3)
      ORDER BY v.user_sub <> $1, lower(v.name), v.created_at LIMIT ${LIST_LIMIT}`,
    [...(await readerValues(actor)), page ?? null],
  );
  return rows.map((row) => present(row, actor));
}

const refuseDuplicate = (error: unknown): never => {
  if (isUniqueViolation(error)) throw new AppError('Nama tampilan sudah digunakan', 409, { code: 'SAVED_VIEW_DUPLICATE' });
  throw error;
};

/** Finds a view this person may change. One they may only open answers 403, one they cannot see 404. */
async function findEditable(db: Queryable, actor: ScopeActor, id: string): Promise<SavedView> {
  const { rows } = await db.query<SavedViewRow>(
    `SELECT ${COLUMNS} FROM saved_views v LEFT JOIN users u ON u.id::text = v.user_sub WHERE ${VISIBLE} AND v.id = $3::uuid FOR UPDATE OF v`,
    [...(await readerValues(actor, db)), id],
  );
  if (!rows[0]) throw new AppError('Tampilan tidak ditemukan', 404);
  const view = present(rows[0], actor);
  if (!view.editable) throw new AppError('Hanya pemilik atau admin yang dapat mengubah tampilan ini', 403);
  return view;
}

async function read(db: Queryable, actor: ScopeActor, id: string): Promise<SavedView> {
  const { rows } = await db.query<SavedViewRow>(`SELECT ${COLUMNS} FROM saved_views v LEFT JOIN users u ON u.id::text = v.user_sub WHERE v.id = $1::uuid`, [id]);
  return present(rows[0], actor);
}

export async function createSavedView(actor: ScopeActor, input: SavedViewInput): Promise<SavedView> {
  const { rows } = await getPgPool()
    .query<{ id: string }>('INSERT INTO saved_views(user_sub, page, name, params, visibility) VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id::text', [
      actor.id, input.page, input.name, JSON.stringify(input.params), input.visibility,
    ])
    .catch(refuseDuplicate);
  return read(getPgPool(), actor, rows[0].id);
}

export async function updateSavedView(actor: ScopeActor, id: string, change: SavedViewChange): Promise<SavedView> {
  return inTransaction(async (client) => {
    const view = await findEditable(client, actor, id);
    const params = change.params ? savedViewParams(view.page, change.params) : view.params;
    await client
      .query('UPDATE saved_views SET name = $2, params = $3::jsonb, visibility = $4, updated_at = NOW() WHERE id = $1::uuid', [
        id, change.name ?? view.name, JSON.stringify(params), change.visibility ?? view.visibility,
      ])
      .catch(refuseDuplicate);
    return read(client, actor, id);
  });
}

export async function deleteSavedView(actor: ScopeActor, id: string): Promise<void> {
  await inTransaction(async (client) => {
    await findEditable(client, actor, id);
    await client.query('DELETE FROM saved_views WHERE id = $1::uuid', [id]);
  });
}
