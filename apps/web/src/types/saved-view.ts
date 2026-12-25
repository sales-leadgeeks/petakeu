export type SavedViewPage = "map" | "analytics";
export type SavedViewVisibility = "private" | "team";

export interface SavedViewInput {
  page: SavedViewPage;
  name: string;
  params: Record<string, string>;
  visibility: SavedViewVisibility;
}

/** A named set of URL filters for one page, of one person or shared with the team. */
export interface SavedView extends SavedViewInput {
  id: string;
  owner: { id: string; name: string | null };
  /** By its owner, and by administrators once it is shared. */
  editable: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SavedViewChange = Partial<Pick<SavedViewInput, "name" | "params" | "visibility">>;
