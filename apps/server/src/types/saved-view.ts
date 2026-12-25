export const SAVED_VIEW_PAGES = ['map', 'analytics'] as const;
export type SavedViewPage = (typeof SAVED_VIEW_PAGES)[number];

export const SAVED_VIEW_VISIBILITIES = ['private', 'team'] as const;
export type SavedViewVisibility = (typeof SAVED_VIEW_VISIBILITIES)[number];

/** URL query values restored when a view is loaded (whitelisted per page). */
export type SavedViewParams = Record<string, string>;

export interface SavedViewInput {
  page: SavedViewPage;
  name: string;
  params: SavedViewParams;
  visibility: SavedViewVisibility;
}

export interface SavedView extends SavedViewInput {
  id: string;
  owner: { id: string; name: string | null };
  /** By its owner, and by administrators once it is shared. */
  editable: boolean;
  createdAt: string;
  updatedAt: string;
}

/** What is left out stays as it is. */
export interface SavedViewChange {
  name?: string;
  /** Checked against the page of the view. */
  params?: Record<string, unknown>;
  visibility?: SavedViewVisibility;
}
