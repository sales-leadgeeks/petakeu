import { Router } from 'express';

import { authController } from '../../controllers/auth-controller';
import { requireAuth } from '../../middleware/auth';
import { mailLimit, signInLimit } from '../../middleware/rate-limit';
import { ownSiteOnly } from '../../middleware/same-site';

export const authRouter = Router();

authRouter.use(ownSiteOnly);

// For people who are not signed in yet.
authRouter.get('/options', authController.options);
authRouter.post('/login', signInLimit, authController.signIn);
authRouter.post('/second-factor', signInLimit, authController.secondFactor);
authRouter.post('/oidc/start', signInLimit, authController.startSso);
authRouter.post('/oidc/finish', signInLimit, authController.finishSso);
authRouter.post('/refresh', authController.refresh);
authRouter.post('/logout', authController.signOut);
authRouter.post('/forgot-password', mailLimit, authController.forgotPassword);
authRouter.post('/reset-password', signInLimit, authController.reset);
authRouter.post('/invite', signInLimit, authController.showInvite);
authRouter.post('/accept-invite', signInLimit, authController.accept);

// The signed-in user's own account.
authRouter.post('/logout-all', requireAuth, authController.signOutEverywhere);
authRouter.post('/change-password', requireAuth, authController.changeOwnPassword);
authRouter.get('/sessions', requireAuth, authController.sessions);
authRouter.delete('/sessions/:sessionId', requireAuth, authController.revokeSession);
authRouter.get('/two-factor', requireAuth, authController.twoFactor);
authRouter.post('/two-factor/setup', requireAuth, authController.setUpTwoFactor);
authRouter.post('/two-factor/enable', requireAuth, authController.enableTwoFactor);
authRouter.post('/two-factor/disable', requireAuth, authController.disableTwoFactor);
authRouter.post('/two-factor/recovery-codes', requireAuth, authController.newRecoveryCodes);
authRouter.post('/two-factor/recovery-codes/kept', requireAuth, authController.recoveryCodesKept);
