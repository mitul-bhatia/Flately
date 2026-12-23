import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthTransport } from './auth.transport'
import { setAccessTokenGetter } from './api'

describe('authentication transport request contract', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('includes credentials in all cookie-issuing auth endpoints and posts exchange code in JSON', async () => {
    vi.stubGlobal('window', { setTimeout, clearTimeout })
    setAccessTokenGetter(() => null)
    const requests: { path: string; method?: string; credentials?: string; body?: BodyInit | null }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      requests.push({ path: new URL(url).pathname, method: init.method, credentials: init.credentials, body: init.body })
      return new Response(JSON.stringify({ accessToken: 'test', user: { id: '1', email: 'demo@example.invalid' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }))
    const transport = new AuthTransport()
    await transport.signInWithPassword({ email: 'demo@example.invalid', password: 'test-only' })
    await transport.signUpWithPassword({ email: 'demo@example.invalid', password: 'test-only' })
    await transport.exchangeGoogleAuthCode('test-code')
    expect(requests.map(({path, method, credentials}) => [path, method, credentials])).toEqual([
      ['/auth/login', 'POST', 'include'],
      ['/auth/signup', 'POST', 'include'],
      ['/auth/google/exchange', 'POST', 'include'],
    ])
    expect(JSON.parse(String(requests[2].body))).toEqual({ code: 'test-code' })
  })
})
