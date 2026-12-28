import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import env from '../../config/env';
import prisma from '../../config/prisma';
import { AuthSession, EmailCredentials } from '../../types/auth';
import {
  AuthorizationRequest,
  StoredSession,
  consumeAuthorizationRequest,
  consumeExchangeCode as takeExchangeCode,
  createAuthorizationRequest,
  storeExchangeCode,
} from './oauth-state.store';
import {
  newSessionId,
  registerSession,
  revokeFamily,
  revokeSession,
  rotateSession,
} from './session.store';

type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
};

type EmailAuthIntent = 'signup' | 'signin';
type OAuthProvider = 'google';

interface EmailAuthStrategy {
  execute(credentials: EmailCredentials): Promise<AuthSession>;
}

interface OAuthAuthorizationStrategy {
  getAuthorizationUrl(source?: string, redirectOrigin?: string): Promise<string>;
  completeAuthorization(
    code: string,
    state: string,
  ): Promise<{ exchangeCode: string; source?: string; redirectOrigin?: string }>;
  consumeExchangeCode(code: string): Promise<IssuedSession>;
}

interface EmailAuthStrategyFactory {
  create(intent: EmailAuthIntent): EmailAuthStrategy;
}

interface OAuthAuthorizationStrategyFactory {
  create(provider: OAuthProvider): OAuthAuthorizationStrategy;
}

type GoogleUserProfile = {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
};

type IssuedSession = AuthSession & { refreshToken: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' ? value : undefined;
}

function sanitizeSource(source?: string): string | undefined {
  if (typeof source !== 'string') {
    return undefined;
  }

  const trimmed = source.trim().toLowerCase();
  return trimmed || undefined;
}

function sanitizeRedirectOrigin(origin?: string): string | undefined {
  if (typeof origin !== 'string') {
    return undefined;
  }

  try {
    const parsed = new URL(origin);
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Issue an access token plus a refresh token that is bound to a session record.
 * The session is what makes logout and rotation possible.
 */
async function createSession(
  user: SessionUser,
  familyId = newSessionId(),
): Promise<IssuedSession> {
  const jti = newSessionId();

  const accessToken = jwt.sign(
    { sub: user.id },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN as any, algorithm: 'HS256' },
  );
  const refreshToken = jwt.sign(
    { sub: user.id, jti, fam: familyId, type: 'refresh' },
    env.JWT_REFRESH_SECRET,
    { expiresIn: '7d', algorithm: 'HS256' },
  );

  await registerSession(jti, { userId: user.id, familyId });

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      picture: user.picture,
    },
  };
}

class EmailSignUpStrategy implements EmailAuthStrategy {
  async execute(credentials: EmailCredentials & { name?: string }): Promise<IssuedSession> {
    const email = normalizeEmail(credentials.email);

    const existing = await prisma.user.findUnique({
      where: { email },
    });

    if (existing) {
      throw new Error('EMAIL_ALREADY_EXISTS');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(credentials.password, salt);

    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name: credentials.name,
      },
    });

    return createSession(user);
  }
}

class EmailSignInStrategy implements EmailAuthStrategy {
  async execute(credentials: EmailCredentials): Promise<IssuedSession> {
    const email = normalizeEmail(credentials.email);

    const user = await prisma.user.findUnique({
      where: { email },
    });

    if (!user || !user.passwordHash) {
      throw new Error('INVALID_CREDENTIALS');
    }

    const isValid = await bcrypt.compare(credentials.password, user.passwordHash);

    if (!isValid) {
      throw new Error('INVALID_CREDENTIALS');
    }

    return createSession(user);
  }
}

class GoogleOAuthStrategy implements OAuthAuthorizationStrategy {
  private getGoogleConfig(): {
    clientId: string;
    clientSecret: string;
    callbackUrl: string;
  } {
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID.trim();
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET.trim();
    const callbackUrl = env.GOOGLE_OAUTH_CALLBACK_URL.trim();

    if (!clientId || !clientSecret || !callbackUrl) {
      throw new Error('GOOGLE_OAUTH_NOT_CONFIGURED');
    }

    return { clientId, clientSecret, callbackUrl };
  }

  private async fetchGoogleUserProfile(
    code: string,
    codeVerifier: string,
  ): Promise<GoogleUserProfile> {
    const config = this.getGoogleConfig();

    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.callbackUrl,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenResponse.ok) {
      throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
    }

    const tokenPayload = await tokenResponse.json();
    if (!isRecord(tokenPayload)) {
      throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
    }

    const accessToken = readString(tokenPayload, 'access_token');
    if (!accessToken) {
      throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');
    }

    const userInfoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!userInfoResponse.ok) {
      throw new Error('GOOGLE_USERINFO_FETCH_FAILED');
    }

    const userInfoPayload = await userInfoResponse.json();
    if (!isRecord(userInfoPayload)) {
      throw new Error('GOOGLE_USERINFO_FETCH_FAILED');
    }

    const sub = readString(userInfoPayload, 'sub');
    const email = readString(userInfoPayload, 'email');
    const emailVerifiedRaw = userInfoPayload.email_verified;
    const emailVerified = emailVerifiedRaw === true || emailVerifiedRaw === 'true';

    if (!sub || !email) {
      throw new Error('GOOGLE_USERINFO_FETCH_FAILED');
    }

    if (!emailVerified) {
      throw new Error('GOOGLE_EMAIL_NOT_VERIFIED');
    }

    return {
      sub,
      email,
      name: readString(userInfoPayload, 'name') ?? null,
      picture: readString(userInfoPayload, 'picture') ?? null,
    };
  }

  async getAuthorizationUrl(source?: string, redirectOrigin?: string): Promise<string> {
    const config = this.getGoogleConfig();

    const request: Omit<AuthorizationRequest, 'codeVerifier'> = {
      source: sanitizeSource(source),
      redirectOrigin: sanitizeRedirectOrigin(redirectOrigin),
    };

    const { state, codeChallenge } = await createAuthorizationRequest(request);

    const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizationUrl.searchParams.set('client_id', config.clientId);
    authorizationUrl.searchParams.set('redirect_uri', config.callbackUrl);
    authorizationUrl.searchParams.set('response_type', 'code');
    authorizationUrl.searchParams.set('scope', 'openid email profile');
    authorizationUrl.searchParams.set('state', state);
    authorizationUrl.searchParams.set('prompt', 'select_account');
    authorizationUrl.searchParams.set('code_challenge', codeChallenge);
    authorizationUrl.searchParams.set('code_challenge_method', 'S256');

    return authorizationUrl.toString();
  }

  async completeAuthorization(
    code: string,
    state: string,
  ): Promise<{ exchangeCode: string; source?: string; redirectOrigin?: string }> {
    const request = await consumeAuthorizationRequest(state);
    const googleProfile = await this.fetchGoogleUserProfile(code, request.codeVerifier);
    const email = normalizeEmail(googleProfile.email);

    const existingByGoogleId = await prisma.user.findFirst({
      where: {
        googleId: googleProfile.sub,
      },
    });

    let user: SessionUser;

    if (existingByGoogleId) {
      user = await prisma.user.update({
        where: {
          id: existingByGoogleId.id,
        },
        data: {
          name: googleProfile.name,
          picture: googleProfile.picture,
        },
      });
    } else {
      const existingByEmail = await prisma.user.findUnique({ where: { email } });

      if (existingByEmail) {
        user = await prisma.user.update({
          where: { id: existingByEmail.id },
          data: {
            googleId: googleProfile.sub,
            name: googleProfile.name ?? existingByEmail.name,
            picture: googleProfile.picture ?? existingByEmail.picture,
          },
        });
      } else {
        user = await prisma.user.create({
          data: {
            email,
            passwordHash: null,
            googleId: googleProfile.sub,
            name: googleProfile.name,
            picture: googleProfile.picture,
          },
        });
      }
    }

    const session = await createSession(user);
    const exchangeCode = newSessionId();

    const stored: StoredSession = {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      user: session.user,
    };
    await storeExchangeCode(exchangeCode, stored);

    return {
      exchangeCode,
      source: request.source,
      redirectOrigin: request.redirectOrigin,
    };
  }

  async consumeExchangeCode(code: string): Promise<IssuedSession> {
    const stored = await takeExchangeCode(code);
    return stored as IssuedSession;
  }
}

class DefaultEmailAuthStrategyFactory implements EmailAuthStrategyFactory {
  private readonly creators: Record<EmailAuthIntent, () => EmailAuthStrategy> = {
    signup: () => new EmailSignUpStrategy(),
    signin: () => new EmailSignInStrategy(),
  };

  create(intent: EmailAuthIntent): EmailAuthStrategy {
    const creator = this.creators[intent];

    if (!creator) {
      throw new Error('UNSUPPORTED_EMAIL_AUTH_INTENT');
    }

    return creator();
  }
}

class DefaultOAuthAuthorizationStrategyFactory implements OAuthAuthorizationStrategyFactory {
  create(provider: OAuthProvider): OAuthAuthorizationStrategy {
    switch (provider) {
      case 'google':
        return new GoogleOAuthStrategy();
      default:
        throw new Error('GOOGLE_OAUTH_NOT_CONFIGURED');
    }
  }
}

class AuthStrategyFactory {
  constructor(
    private readonly emailFactory: EmailAuthStrategyFactory,
    private readonly oauthFactory: OAuthAuthorizationStrategyFactory,
  ) {}

  createEmailStrategy(intent: EmailAuthIntent): EmailAuthStrategy {
    return this.emailFactory.create(intent);
  }

  createOAuthStrategy(provider: OAuthProvider): OAuthAuthorizationStrategy {
    return this.oauthFactory.create(provider);
  }
}

function createAuthStrategyFactory(): AuthStrategyFactory {
  return new AuthStrategyFactory(
    new DefaultEmailAuthStrategyFactory(),
    new DefaultOAuthAuthorizationStrategyFactory(),
  );
}

export async function signUpWithEmail(
  credentials: EmailCredentials & { name?: string },
): Promise<IssuedSession> {
  const factory = createAuthStrategyFactory();
  return factory.createEmailStrategy('signup').execute(credentials) as Promise<IssuedSession>;
}

export async function signInWithEmail(credentials: EmailCredentials): Promise<IssuedSession> {
  const factory = createAuthStrategyFactory();
  return factory.createEmailStrategy('signin').execute(credentials) as Promise<IssuedSession>;
}

export async function getGoogleAuthorizationUrl(
  source?: string,
  redirectOrigin?: string,
): Promise<string> {
  const factory = createAuthStrategyFactory();
  return factory.createOAuthStrategy('google').getAuthorizationUrl(source, redirectOrigin);
}

export async function completeGoogleAuthorization(
  code: string,
  state: string,
): Promise<{ exchangeCode: string; source?: string; redirectOrigin?: string }> {
  const factory = createAuthStrategyFactory();
  return factory.createOAuthStrategy('google').completeAuthorization(code, state);
}

export async function consumeGoogleExchangeCode(code: string): Promise<IssuedSession> {
  const factory = createAuthStrategyFactory();
  return factory.createOAuthStrategy('google').consumeExchangeCode(code);
}

type RefreshPayload = {
  sub: string;
  jti: string;
  fam: string;
  type: 'refresh';
};

function verifyRefreshToken(refreshToken: string): RefreshPayload {
  const payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, {
    algorithms: ['HS256'],
  }) as Partial<RefreshPayload>;

  if (
    payload.type !== 'refresh' ||
    typeof payload.sub !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.fam !== 'string'
  ) {
    throw new Error('UNAUTHORIZED');
  }

  return payload as RefreshPayload;
}

/**
 * Rotate a refresh token. Returns a fresh pair, or throws REFRESH_TOKEN_REUSED
 * when the presented token had already been rotated, which revokes the family.
 */
export async function refreshAuthSession(
  refreshToken: string,
): Promise<{ accessToken: string; refreshToken: string }> {
  const payload = verifyRefreshToken(refreshToken);

  const rotation = await rotateSession(payload.jti, {
    userId: payload.sub,
    familyId: payload.fam,
  });

  if (rotation.status === 'reuse_detected') {
    throw new Error('REFRESH_TOKEN_REUSED');
  }

  if (rotation.status === 'unknown') {
    throw new Error('UNAUTHORIZED');
  }

  const accessToken = jwt.sign(
    { sub: payload.sub },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN as any, algorithm: 'HS256' },
  );

  const nextRefreshToken = jwt.sign(
    { sub: payload.sub, jti: rotation.jti, fam: payload.fam, type: 'refresh' },
    env.JWT_REFRESH_SECRET,
    { expiresIn: '7d', algorithm: 'HS256' },
  );

  return { accessToken, refreshToken: nextRefreshToken };
}

export async function revokeAuthSession(refreshToken: string | undefined): Promise<void> {
  if (!refreshToken) return;

  try {
    const payload = verifyRefreshToken(refreshToken);
    await revokeSession(payload.jti);
  } catch {
    // An unparseable or expired token is already unusable; nothing to revoke.
  }
}

/** Used when reuse is detected to make sure no sibling session survives. */
export async function revokeAuthSessionFamily(familyId: string): Promise<number> {
  return revokeFamily(familyId);
}
