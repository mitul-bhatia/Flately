import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiRequest, invalidateSessionRefresh, refreshSessionAccessToken, setAccessTokenGetter, setAccessTokenSetter, setUnauthorizedHandler } from './api'

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const request = () => apiRequest<{ ok: boolean }>({ method: 'GET', url: '/users/me' })

describe('session refresh coordination', () => {
  let token: string | null
  let onUnauthorized: ReturnType<typeof vi.fn>

  beforeEach(() => {
    invalidateSessionRefresh()
    token = 'old'
    onUnauthorized = vi.fn()
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    setAccessTokenGetter(() => token)
    setAccessTokenSetter((next) => { token = next })
    setUnauthorizedHandler(() => onUnauthorized())
  })

  afterEach(() => {
    invalidateSessionRefresh()
    setAccessTokenGetter(() => null)
    setAccessTokenSetter(() => undefined)
    setUnauthorizedHandler(() => undefined)
    vi.unstubAllGlobals()
  })

  it('shares one refresh and retries all concurrent expired requests with the new token', async () => {
    let refreshCalls = 0
    const authHeaders: string[] = []
    let allowRefresh!: (r: Response) => void
    const refreshResponse = new Promise<Response>((resolve) => { allowRefresh = resolve })
    const mockFetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++
        expect(init.credentials).toBe('include')
        return refreshResponse
      }
      const header = new Headers(init.headers).get('Authorization')!
      authHeaders.push(header)
      return header === 'Bearer new' ? json({ ok: true }) : json({}, 401)
    })
    vi.stubGlobal('fetch', mockFetch)

    const first = request()
    const second = request()
    const third = request()
    await vi.waitFor(() => expect(refreshCalls).toBe(1))
    allowRefresh(json({ accessToken: 'new' }))
    expect(await Promise.all([first, second, third])).toEqual([{ok:true}, {ok:true}, {ok:true}])
    expect(refreshCalls).toBe(1)
    expect(authHeaders.filter((h) => h === 'Bearer new')).toHaveLength(3)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('reuses the refreshed token for a late stale 401 rather than refreshing again', async () => {
    let oldCalls = 0
    let refreshCalls = 0
    let allowLate!: (r: Response) => void
    const late = new Promise<Response>((resolve) => { allowLate = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++
        return json({ accessToken: 'new' })
      }
      if (new Headers(init.headers).get('Authorization') === 'Bearer new') return json({ ok: true })
      oldCalls++
      return oldCalls === 2 ? late : json({}, 401)
    }))
    const first = request()
    const second = request()
    expect(await first).toEqual({ ok: true })
    allowLate(json({}, 401))
    expect(await second).toEqual({ ok: true })
    expect(refreshCalls).toBe(1)
  })

  it('notifies once when shared refresh fails and rejects all waiting requests', async () => {
    let refreshCalls = 0
    let allowRefresh!: (r: Response) => void
    const refreshResponse = new Promise<Response>((resolve) => { allowRefresh = resolve })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls++
        return refreshResponse
      }
      return json({}, 401)
    }))
    const first = request()
    const second = request()
    const both = Promise.allSettled([first, second])
    await vi.waitFor(() => expect(refreshCalls).toBe(1))
    allowRefresh(json({}, 401))
    const outcomes = await both
    expect(outcomes.every((r) => r.status === 'rejected')).toBe(true)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('keeps bootstrap unauthenticated if the server cannot refresh the session', async () => {
    token = null
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 401)))
    await expect(refreshSessionAccessToken()).rejects.toThrow()
    expect(token).toBeNull()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('discards an old account refresh after logout or session replacement', async () => {
    let allowRefresh!: (r: Response) => void
    const response = new Promise<Response>((resolve) => { allowRefresh = resolve })
    vi.stubGlobal('fetch', vi.fn(async () => response))
    const refresh = refreshSessionAccessToken(true)
    invalidateSessionRefresh()
    token = 'another-account'
    allowRefresh(json({ accessToken: 'old-account-refreshed' }))
    await expect(refresh).rejects.toThrow('Session changed during refresh')
    expect(token).toBe('another-account')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('supports explicit session bootstrap without persisted access tokens', async () => {
    token = null
    vi.stubGlobal('fetch', vi.fn(async () => json({accessToken:'new'})))
    await expect(refreshSessionAccessToken()).resolves.toBe('new')
    expect(token).toBe('new')
  })
})
