/** Effective region scope of a user (Step 5.3). */
export interface UserScope {
  /** True for admins and for users with no `user_region_scopes` rows. */
  unrestricted: boolean;
  /** Expanded (ids + all descendants) region ids; empty when unrestricted. */
  regionIds: string[];
  /** Provinces with at least one of these regions: valid as a filter, though not all of them may be seen. */
  provinceIds: string[];
}

export interface ScopeRegion {
  regionId: string;
  name: string;
  level: number;
}

export interface MeResponse {
  sub: string;
  email: string;
  name: string;
  role: string;
  /** Name of the identity provider when this account has no other way in, so that a password does not count. */
  signInThrough: string | null;
  scope: Omit<UserScope, 'provinceIds'> & { regions: ScopeRegion[] };
}
