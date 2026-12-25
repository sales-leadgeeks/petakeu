import { Router } from 'express';

import { authController } from '../../controllers/auth-controller';
import { requireAuth } from '../../middleware/auth';
import { ownSiteOnly } from '../../middleware/same-site';

export const authRouter = Router();

authRouter.use(ownSiteOnly);

// For people who are not signed in yet.
authRouter.get('/options', authController.options);
authRouter.post('/login', authController.signIn);
authRouter.post('/second-factor', authController.secondFactor);
authRouter.post('/oidc/start', authController.startSso);
authRouter.post('/oidc/finish', authController.finishSso);
authRouter.post('/refresh', authController.refresh);
authRouter.post('/logout', authController.signOut);
authRouter.post('/forgot-password', authController.forgotPassword);
authRouter.post('/reset-password', authController.reset);
authRouter.post('/invite', authController.showInvite);
authRouter.post('/accept-invite', authController.accept);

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
