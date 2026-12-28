# Shared state, Google sign-in and the AI brief

This note explains how Flately uses Redis, why Google sign-in is built the way it
is, and where the AI feature lives. It is written to be defensible line by line.

## 1. Redis is a dependency, not decoration

`backend/src/config/kv.ts` defines one contract, `KeyValueStore`, with two
implementations:

- `RedisKeyValueStore` — used whenever `REDIS_URL` is set.
- `InMemoryKeyValueStore` — used in tests and local dev, and the automatic
  fallback when Redis is missing.

Every feature goes through the contract, so the same code paths run in tests and
production. `GET /health` reports which backend is live:

```json
{ "status": "ok", "sharedState": { "backend": "redis", "healthy": true } }
```

Two primitives are atomic on the server rather than read-then-write:

- `take(key)` runs a Lua `GET`+`DEL`, so a single-use token has exactly one winner
  even with concurrent requests.
- `increment(key, ttl)` runs a Lua `INCR`+`EXPIRE`, so a fixed window cannot lose
  its expiry on the first call.

What uses it:

| Feature | Key space | Why shared state |
| --- | --- | --- |
| OAuth state + PKCE verifier | `auth:oauth:state:*` | A callback can land on any instance |
| One-time sign-in exchange code | `auth:oauth:exchange:*` | Same, plus single use |
| Refresh-token sessions | `auth:session:*`, `auth:family:*` | Logout and rotation must be global |
| Discovery feed cache | `feed:*` | Cache-aside with invalidation on swipe |
| Rate limits | `rl:*`, `rl_auth:*` | A per-instance limit multiplies by replica count |
| Presence | `presence:sockets:*`, `presence:lastseen:*` | Sockets live on one instance; readers may be on another |
| AI brief cache, lock, quota | `ai:brief:*`, `ai:lock:*`, `ai:quota:*` | One model call per pair, one quota per user |
| Swipe idempotency | `idem:swipe:*` | Retries can hit different instances |

## 2. Google sign-in

Flow:

1. `GET /auth/google?source=...&origin=...` creates a `state`, a PKCE verifier and
   an S256 challenge, stores the verifier under the state in Redis with a 10
   minute TTL, and redirects to Google with `code_challenge`.
2. Google returns to `/auth/google/callback` with `code` and `state`.
3. The callback consumes the state atomically (single use), exchanges the code
   with the `code_verifier`, and reads the profile from `openidconnect`.
4. It links by `googleId`, then by verified email, then creates the user.
5. The session goes into a one-time exchange code (15 minute TTL) that the SPA
   redeems at `POST /auth/google/exchange`; the refresh token is set as an
   HttpOnly cookie.

Why each part exists:

- **State in Redis** — the old implementation kept it in a `Map`. That breaks on
  restart and across instances, and allows replay. `take` makes replay impossible.
- **PKCE** — the authorization code alone is useless without the verifier, which
  never leaves the server.
- **Exchange code** — the SPA never handles a long-lived token from a URL.
- **Cookie policy** — the refresh cookie is `SameSite=None; Secure` when the SPA
  and API are on different sites, `Lax` when they are not, and its path is
  `/auth` so `/auth/refresh` and `/auth/logout` both receive it.

Refresh tokens are JWTs carrying `jti` and `fam`. A session is only valid while
`auth:session:<jti>` exists:

- Refresh rotates: the old `jti` is deleted and a new one is issued in the same
  family.
- Presenting a rotated token is reuse: the whole family is revoked.
- Logout deletes the `jti`.

## 3. The AI feature

`GET /ai/match-brief/:userId` returns:

```json
{
  "headline": "88% fit, strongest on cleanliness",
  "summary": "…",
  "talkingPoints": ["…", "…"],
  "watchOut": "budget: …",
  "icebreaker": "…",
  "source": "ai",
  "cached": false,
  "generatedAt": "2026-12-28T10:00:00.000Z",
  "model": "llama-3.3-70b-versatile",
  "quotaRemaining": 39
}
```

How a request is served (`backend/src/modules/ai/brief.service.ts`):

1. Load one match context (eligibility, both preference sets, derived factors).
   The AI answer and the rules answer are built from the same facts, so they can
   never disagree.
2. Cache-aside on a key derived from those facts. A cached brief cannot describe
   different preferences than the ones that produced it.
3. Single-flight: `SET NX PX` on `ai:lock:<key>`. Losers wait briefly, then answer
   from rules rather than queueing behind the model.
4. Quota: one `INCR` per user per UTC day, consumed only when a model call is
   about to happen. Cache hits and fallbacks are free.
5. Call the model through a circuit breaker with an 8s timeout. Output must parse
   as JSON and pass strict length/shape checks; anything else is discarded.
6. Fall back to a deterministic rules brief. AI briefs cache for a day; rules
   briefs cache for ten minutes so a recovered model is picked up.

The prompt contains only derived facts and a first name. No profile free text is
sent, so a bio field cannot inject instructions into the model.

## 4. Presence and typing

`presence:sockets:<userId>` is a set of socket ids with a 300s TTL. A user is
online while the set is non-empty. Because the set is shared, an instance can
answer for a socket it does not hold; the TTL prevents ghost presence after a
crash. Typing events ride the Socket.IO Redis adapter, so they reach sockets on
other instances.

## 5. Running it

```bash
# backend
cd backend
REDIS_URL=redis://localhost:6379 npm run dev

# tests (Redis integration suite runs when REDIS_URL is set)
REDIS_URL=redis://localhost:6379 npx vitest run
```

Environment variables added by this work:

| Variable | Default | Meaning |
| --- | --- | --- |
| `AI_BRIEF_CACHE_TTL_SECONDS` | `86400` | How long an AI brief is cached |
| `AI_BRIEF_DAILY_QUOTA` | `40` | Model calls per user per day |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | `5` | Consecutive failures before the breaker opens |
| `AI_CIRCUIT_COOLDOWN_SECONDS` | `30` | How long the breaker stays open |
