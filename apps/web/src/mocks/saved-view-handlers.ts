import { http, HttpResponse } from "msw";

import { SAVED_VIEW_NAME_MAX_LENGTH, SAVED_VIEW_PARAM_KEYS } from "../lib/saved-views";

import { actorOf } from "./identity";

import type { SavedView, SavedViewChange, SavedViewInput, SavedViewPage } from "../types/saved-view";

/** Mock of `/saved-views`: own views and the ones shared with the team. */

type StoredView = Omit<SavedView, "editable">;
let views: StoredView[] = [];

const fail = (status: number, error: string) => HttpResponse.json({ error }, { status });
const validName = (name: unknown): name is string => typeof name === "string" && name.trim().length > 0 && name.trim().length <= SAVED_VIEW_NAME_MAX_LENGTH;
const validParams = (page: SavedViewPage, params: Record<string, unknown>) =>
  Object.entries(params).every(([key, value]) => SAVED_VIEW_PARAM_KEYS[page].includes(key) && typeof value === "string");

export const savedViewHandlers = ["/api", "/api/v1"].flatMap((prefix) => {
  const present = (request: Request, view: StoredView): SavedView => {
    const actor = actorOf(request.headers);
    return { ...view, editable: view.owner.id === actor.sub || (actor.role === "admin" && view.visibility === "team") };
  };
  const visible = (request: Request) => views.filter((view) => view.visibility === "team" || view.owner.id === actorOf(request.headers).sub);
  const taken = (owner: string, page: SavedViewPage, name: string, except?: string) => views.some((view) => view.owner.id === owner && view.page === page && view.name === name && view.id !== except);
  /** The view, or the refusal the server would give. */
  const editable = (request: Request, id: unknown) => {
    const view = visible(request).find((item) => item.id === id);
    if (!view) return fail(404, "Tampilan tidak ditemukan");
    return present(request, view).editable ? view : fail(403, "Hanya pemilik atau admin yang dapat mengubah tampilan ini");
  };

  return [
    http.get(`${prefix}/saved-views`, ({ request }) => {
      const actor = actorOf(request.headers);
      if (actor.role === "public") return fail(401, "Silakan masuk terlebih dahulu");
      const page = new URL(request.url).searchParams.get("page");
      const data = visible(request)
        .filter((view) => !page || view.page === page)
        .map((view) => present(request, view))
        .sort((a, b) => Number(a.owner.id !== actor.sub) - Number(b.owner.id !== actor.sub) || a.name.localeCompare(b.name));
      return HttpResponse.json({ data });
    }),
    http.post(`${prefix}/saved-views`, async ({ request }) => {
      const actor = actorOf(request.headers);
      if (actor.role === "public") return fail(401, "Silakan masuk terlebih dahulu");
      const { page, name, params = {}, visibility = "private" } = (await request.json()) as SavedViewInput;
      if (!SAVED_VIEW_PARAM_KEYS[page] || !validName(name) || !validParams(page, params)) return fail(400, "Isian tidak valid");
      if (taken(actor.sub, page, name.trim())) return fail(409, "Nama tampilan sudah digunakan");
      const now = new Date().toISOString();
      const view: StoredView = { id: crypto.randomUUID(), page, name: name.trim(), params, visibility, owner: { id: actor.sub, name: actor.name }, createdAt: now, updatedAt: now };
      views = [...views, view];
      return HttpResponse.json({ data: present(request, view) }, { status: 201 });
    }),
    http.patch(`${prefix}/saved-views/:id`, async ({ request, params: { id } }) => {
      const view = editable(request, id);
      if (view instanceof Response) return view;
      const change = (await request.clone().json()) as SavedViewChange;
      if ((change.name !== undefined && !validName(change.name)) || (change.params && !validParams(view.page, change.params))) return fail(400, "Isian tidak valid");
      if (change.name && taken(view.owner.id, view.page, change.name.trim(), view.id)) return fail(409, "Nama tampilan sudah digunakan");
      const updated = { ...view, ...change, name: (change.name ?? view.name).trim(), updatedAt: new Date().toISOString() };
      views = views.map((item) => (item.id === view.id ? updated : item));
      return HttpResponse.json({ data: present(request, updated) });
    }),
    http.delete(`${prefix}/saved-views/:id`, ({ request, params }) => {
      const view = editable(request, params.id);
      if (view instanceof Response) return view;
      views = views.filter((item) => item.id !== view.id);
      return new HttpResponse(null, { status: 204 });
    })
  ];
});
