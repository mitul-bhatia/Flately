import { Request, Response } from 'express';
import env from '../../config/env';
import {
  completeGoogleAuthorization,
  consumeGoogleExchangeCode,
  getGoogleAuthorizationUrl,
  refreshAuthSession,
  revokeAuthSession,
  signInWithEmail,
  signUpWithEmail,
} from './auth.service';

const GOOGLE_CALLBACK_ROUTE = '/auth/callback';
const REFRESH_COOKIE = 'flately_refresh';
const REFRESH_COOKIE_PATH = '/auth';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getErrorStatus(error: unknown): number {
  if (!(error instanceof Error)) {
    return 500;
  }

  switch (error.message) {
    case 'INVALID_CREDENTIALS':
      return 401;
    case 'UNAUTHORIZED':
      return 401;
    case 'REFRESH_TOKEN_REUSED':
      return 401;
    case 'EMAIL_ALREADY_EXISTS':
      return 409;
    case 'GOOGLE_OAUTH_NOT_CONFIGURED':
      return 503;
    case 'GOOGLE_STATE_INVALID':
    case 'GOOGLE_EXCHANGE_CODE_INVALID':
    case 'GOOGLE_AUTH_CODE_MISSING':
      return 400;
    default:
      return 500;
  }
}

function sendError(res: Response, error: unknown, fallbackMessage: string): Response {
  const status = getErrorStatus(error);
  return res.status(status).json({
    error: error instanceof Error ? error.message : fallbackMessage,
  });
}

/**
 * The SPA and the API are on different sites in production (Vercel + Render),
 * so a SameSite=Strict cookie is never sent back. Mirror the deployment shape
 * instead of hard-coding a value that silently breaks refresh in production.
 */
function isCrossSiteDeployment(): boolean {
  try {
    const apiOrigin = new URL(env.GOOGLE_OAUTH_CALLBACK_URL).origin;
    const frontendOrigin = new URL(env.FRONTEND_URL).origin;
    return apiOrigin !== frontendOrigin;
  } catch {
    return process.env.NODE_ENV === 'production';
  }
}

function refreshCookieOptions() {
  const crossSite = isCrossSiteDeployment();
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: (crossSite ? 'none' : 'lax') as 'none' | 'lax',
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
    path: REFRESH_COOKIE_PATH,
  };
}

function setRefreshCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOptions());
}

function clearRefreshCookie(res: Response): void {
  const { maxAge, ...options } = refreshCookieOptions();
  void maxAge;
  res.clearCookie(REFRESH_COOKIE, options);
}

function readRefreshCookie(req: Request): string | undefined {
  const rawCookies = req.headers.cookie;
  if (!rawCookies) return undefined;
  const match = rawCookies.match(/(?:^|;) *flately_refresh=([^;]*)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

function resolveFrontendBaseUrl(req: Request, origin?: string): string {
  if (origin) {
    try {
      const parsed = new URL(origin);
      return `${parsed.origin}/`;
    } catch {
      // Ignore invalid origin and fall back to configured URL.
    }
  }

  return env.FRONTEND_URL;
}

function redirectToLoginWithError(baseUrl: string, message: string): string {
  const redirectUrl = new URL('/login', baseUrl);
  redirectUrl.searchParams.set('error', message);
  return redirectUrl.toString();
}

export async function signup(req: Request, res: Response): Promise<void> {
  try {
    const { email, password, name } = req.body as {
      email?: string;
      password?: string;
      name?: string;
    };

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const session = await signUpWithEmail({ email, password, name });

    setRefreshCookie(res, session.refreshToken);
    res.status(201).json({ accessToken: session.accessToken, user: session.user });
  } catch (error) {
    sendError(res, error, 'Signup failed');
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const { email, password } = req.body as {
      email?: string;
      password?: string;
    };

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const session = await signInWithEmail({ email, password });

    setRefreshCookie(res, session.refreshToken);
    res.status(200).json({ accessToken: session.accessToken, user: session.user });
  } catch (error) {
    sendError(res, error, 'Login failed');
  }
}

export async function startGoogleAuth(req: Request, res: Response): Promise<void> {
  try {
    const sourceRaw = req.query.source;
    const source = typeof sourceRaw === 'string' ? sourceRaw : undefined;
    const originRaw = req.query.origin;
    const redirectOriginRaw = req.query.redirectOrigin;
    const origin =
      typeof originRaw === 'string'
        ? originRaw
        : typeof redirectOriginRaw === 'string'
          ? redirectOriginRaw
          : undefined;
    const url = await getGoogleAuthorizationUrl(source, origin);
    res.redirect(url);
  } catch (error) {
    sendError(res, error, 'Google OAuth unavailable');
  }
}

export async function googleCallback(req: Request, res: Response): Promise<void> {
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;

  if (!code || !state) {
    const frontendBaseUrl = resolveFrontendBaseUrl(req);
    res.redirect(redirectToLoginWithError(frontendBaseUrl, 'GOOGLE_AUTH_CODE_MISSING'));
    return;
  }

  try {
    const completion = await completeGoogleAuthorization(code, state);
    const frontendBaseUrl = resolveFrontendBaseUrl(req, completion.redirectOrigin);
    const redirectUrl = new URL(GOOGLE_CALLBACK_ROUTE, frontendBaseUrl);

    redirectUrl.searchParams.set('code', completion.exchangeCode);

    if (completion.source) {
      redirectUrl.searchParams.set('source', completion.source);
    }

    res.redirect(redirectUrl.toString());
  } catch (error) {
    const frontendBaseUrl = resolveFrontendBaseUrl(req);
    const message = error instanceof Error ? error.message : 'GOOGLE_AUTH_FAILED';
    res.redirect(redirectToLoginWithError(frontendBaseUrl, message));
  }
}

export async function exchangeGoogleCode(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as { code?: unknown };
  const bodyCode = typeof body.code === 'string' ? body.code : undefined;
  const queryCode = typeof req.query.code === 'string' ? req.query.code : undefined;
  const code = bodyCode ?? queryCode;

  if (!code) {
    res.status(400).json({ error: 'GOOGLE_AUTH_CODE_MISSING' });
    return;
  }

  try {
    const session = await consumeGoogleExchangeCode(code);
    setRefreshCookie(res, session.refreshToken);
    res.status(200).json({ accessToken: session.accessToken, user: session.user });
  } catch (error) {
    sendError(res, error, 'Google exchange failed');
  }
}

export async function refresh(req: Request, res: Response): Promise<void> {
  const refreshToken = readRefreshCookie(req);

  if (!refreshToken) {
    res.status(401).json({ error: 'UNAUTHORIZED' });
    return;
  }

  try {
    const rotated = await refreshAuthSession(refreshToken);
    setRefreshCookie(res, rotated.refreshToken);
    res.status(200).json({ accessToken: rotated.accessToken });
  } catch (error) {
    clearRefreshCookie(res);
    sendError(res, error, 'UNAUTHORIZED');
  }
}

export async function logout(_req: Request, res: Response): Promise<void> {
  const refreshToken = readRefreshCookie(_req);
  await revokeAuthSession(refreshToken);
  clearRefreshCookie(res);
  res.status(204).end();
}
