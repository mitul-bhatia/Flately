import type { PresenceMap } from '@/types'
import { apiRequest } from '@/services/api'

export class PresenceTransport {
  getPresence(userIds: string[]): Promise<PresenceMap> {
    return apiRequest<{ presence: PresenceMap }>({
      method: 'GET',
      url: '/chat/presence',
      params: { userIds: userIds.join(',') },
    }).then((response) => response.presence)
  }
}

const presenceTransport = new PresenceTransport()

export function getPresence(userIds: string[]): Promise<PresenceMap> {
  return presenceTransport.getPresence(userIds)
}
