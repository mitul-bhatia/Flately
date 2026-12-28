import type { DiscoveryProfile, SwipeAction } from '@/types'
import { apiRequest } from '@/services/api'

export type MatchExplanation = { text: string; source: 'ai' | 'rules' }

export class DiscoveryTransport {
  getMatchExplanation(userId: string): Promise<MatchExplanation> {
    return apiRequest<MatchExplanation>({
      method: 'GET',
      url: `/matching/explain/${encodeURIComponent(userId)}`,
    })
  }

  getDiscoveryFeed(): Promise<DiscoveryProfile[]> {
    return apiRequest<DiscoveryProfile[]>({
      method: 'GET',
      url: '/discovery/feed',
    })
  }

  /**
   * Every swipe carries an Idempotency-Key so a double tap, a retry or a flaky
   * network cannot record the same swipe twice or fire two match checks.
   */
  swipeDiscoveryUser(payload: {
    toUserId: string
    action: SwipeAction
    idempotencyKey?: string
  }): Promise<{ success: boolean; matched?: boolean }> {
    const idempotencyKey =
      payload.idempotencyKey ||
      (typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

    return apiRequest<{ success: boolean; matched?: boolean }>({
      method: 'POST',
      url: '/discovery/swipe',
      data: { toUserId: payload.toUserId, action: payload.action },
      headers: { 'Idempotency-Key': idempotencyKey },
    })
  }
}

const discoveryTransport = new DiscoveryTransport()

export function getDiscoveryFeed(): Promise<DiscoveryProfile[]> {
  return discoveryTransport.getDiscoveryFeed()
}

export function swipeDiscoveryUser(payload: {
  toUserId: string
  action: SwipeAction
  idempotencyKey?: string
}): Promise<{ success: boolean; matched?: boolean }> {
  return discoveryTransport.swipeDiscoveryUser(payload)
}

export function getMatchExplanation(userId: string): Promise<MatchExplanation> {
  return discoveryTransport.getMatchExplanation(userId)
}
