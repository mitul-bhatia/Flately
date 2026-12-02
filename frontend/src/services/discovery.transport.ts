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

  swipeDiscoveryUser(payload: {
    toUserId: string
    action: SwipeAction
  }): Promise<{ success: boolean; matched?: boolean }> {
    return apiRequest<{ success: boolean; matched?: boolean }>({
      method: 'POST',
      url: '/discovery/swipe',
      data: payload,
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
}): Promise<{ success: boolean; matched?: boolean }> {
  return discoveryTransport.swipeDiscoveryUser(payload)
}

export function getMatchExplanation(userId: string): Promise<MatchExplanation> {
  return discoveryTransport.getMatchExplanation(userId)
}
