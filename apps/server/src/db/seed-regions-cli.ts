import '../config/load-environment';

import { loadRegionReference } from '../services/region-reference-service';

import { shutdownPg } from './postgres';

loadRegionReference()
  .then((result) => {
    console.log(result.applied ? `Regions loaded: ${result.matched} matched, ${result.inserted} added` : 'Regions already up to date');
  })
  .catch((error: unknown) => {
    console.error('Loading regions failed', error);
    process.exitCode = 1;
  })
  .finally(() => shutdownPg());
