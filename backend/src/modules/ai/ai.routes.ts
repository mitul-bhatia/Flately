import { Router } from 'express';
import checkJwt from '../../middlewares/jwt.middleware';
import { getAiStatus, getMatchBrief } from './ai.controller';

const router = Router();

router.get('/status', checkJwt, getAiStatus);
router.get('/match-brief/:userId', checkJwt, getMatchBrief);

export default router;
