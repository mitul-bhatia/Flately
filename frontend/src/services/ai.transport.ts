import type { MatchBrief } from '@/types'
import { apiRequest } from '@/services/api'

export class AiTransport {
  getMatchBrief(userId: string, options: { refresh?: boolean } = {}): Promise<MatchBrief> {
    return apiRequest<MatchBrief>({
      method: 'GET',
      url: `/ai/match-brief/${encodeURIComponent(userId)}`,
      params: options.refresh ? { refresh: '1' } : undefined,
    })
  }
}

const aiTransport = new AiTransport()

export function getMatchBrief(userId: string, options: { refresh?: boolean } = {}): Promise<MatchBrief> {
  return aiTransport.getMatchBrief(userId, options)
}
