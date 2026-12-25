import { Request, Response } from 'express';

import { onlyThroughProvider } from '../services/account-service';
import { scopeActorFromUser, scopeService } from '../services/scope-service';
import { asyncHandler } from '../utils/async-handler';

import type { MeResponse } from '../types/scope';

/** GET /api/me: identity plus the effective region scope (any authenticated role). */
const getMe = asyncHandler(async (req: Request, res: Response) => {
  const actor = scopeActorFromUser(req.user);
  const scope = await scopeService.getUserScope(actor);
  const regions = await scopeService.scopeTopRegions(scope);
  const data: MeResponse = {
    sub: actor.id,
    email: req.user?.email ?? '',
    name: req.user?.name ?? '',
    role: actor.role,
    signInThrough: await onlyThroughProvider(actor.id),
    scope: { unrestricted: scope.unrestricted, regionIds: scope.regionIds, regions },
  };
  res.json({ data });
});

export const scopeController = { getMe };
