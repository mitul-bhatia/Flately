import { Router } from 'express';
import checkJwt from '../../middlewares/jwt.middleware';
import { Openchat } from './chat.controller';
import { getPresenceFor } from './presence.controller';

const router = Router();

// Declared before '/:matchId' so 'presence' is not read as a match id.
router.get('/presence', checkJwt, getPresenceFor);
router.get('/:matchId', checkJwt, Openchat);

export default router;
