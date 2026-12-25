/** A region in a user's scope (`level`: 1 = provinsi, 2+ = kabupaten/kota). */
export interface ScopeRegion {
  regionId: string;
  name: string;
  level: number;
}

/** `GET /api/me` — identity plus the effective region scope. */
export interface MeResponse {
  sub: string;
  email: string;
  name: string;
  role: string;
  /** Name of the identity provider when this account has no other way in, so that a password does not count. */
  signInThrough: string | null;
  scope: {
    /** True for admins and for users without any scope rows. */
    unrestricted: boolean;
    /** Expanded region ids (incl. descendants); empty when unrestricted. */
    regionIds: string[];
    /** Topmost regions of the scope, for display. */
    regions: ScopeRegion[];
  };
}
