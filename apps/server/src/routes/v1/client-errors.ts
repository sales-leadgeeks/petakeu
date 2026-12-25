import { Router } from 'express';

import { reportClientError } from '../../controllers/client-error-controller';
import { clientErrorLimit } from '../../middleware/rate-limit';

/** Errors of the web app in a browser. Anyone may send some: a page can break before anyone has signed in. */
export const clientErrorRouter = Router();

clientErrorRouter.post('/', clientErrorLimit, reportClientError);
