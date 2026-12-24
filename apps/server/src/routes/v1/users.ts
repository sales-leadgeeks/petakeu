import { Router } from 'express';

import { userController } from '../../controllers/user-controller';
import { requireAuth, requireRole } from '../../middleware/auth';

export const userRouter = Router();

const adminOnly = [requireAuth, requireRole('admin')];

userRouter.get('/', adminOnly, userController.list);
userRouter.get('/invites', adminOnly, userController.invites);
userRouter.post('/invites', adminOnly, userController.invite);
userRouter.post('/invites/:id/renew', adminOnly, userController.resendInvite);
userRouter.delete('/invites/:id', adminOnly, userController.cancelInvite);
userRouter.patch('/:id', adminOnly, userController.update);
userRouter.put('/:id/regions', adminOnly, userController.setRegions);
userRouter.post('/:id/reset-password', adminOnly, userController.resetPassword);
userRouter.post('/:id/reset-two-factor', adminOnly, userController.resetTwoFactor);
userRouter.post('/:id/end-sessions', adminOnly, userController.endSessions);
