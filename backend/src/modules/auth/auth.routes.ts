import { Router } from 'express';
import {
  exchangeGoogleCode,
  googleCallback,
  login,
  logout,
  refresh,
  signup,
  startGoogleAuth,
} from './auth.controller';

const router = Router();

router.post('/signup', signup);
router.post('/login', login);

router.get('/google', startGoogleAuth);
router.get('/google/start', startGoogleAuth);
router.get('/google/callback', googleCallback);
router.post('/google/exchange', exchangeGoogleCode);

router.post('/refresh', refresh);
router.post('/logout', logout);

export default router;
