export interface ServerToClientEvents {
  message: (data: MessagePayload) => void;
  typing: (data: TypingPayload) => void;
  'presence:state': (data: PresenceSnapshot) => void;
  // Temporary alias kept for backward compatibility with legacy frontend clients.
  new_message: (data: MessagePayload) => void;
  userOnline: (userId: string) => void;
  userOffline: (userId: string) => void;
}

export interface ClientToServerEvents {
  sendMessage: (data: SendMessagePayload) => void;
  typing: (data: TypingPayload) => void;
  presence: (data: { userIds: string[] }) => void;
  joinRoom: (roomId: string) => void;
  leaveRoom: (roomId: string) => void;
  // Temporary aliases kept for backward compatibility.
  send_message: (data: SendMessagePayload) => void;
  join: (conversationId: string) => void;
}

export interface MessagePayload {
  id: string;
  senderId: string;
  content: string;
  createdAt: string;
  timestamp: string;
}

export interface TypingPayload {
  conversationId: string;
  userId?: string;
  isTyping: boolean;
}

export interface PresenceSnapshot {
  presence: Record<string, { online: boolean; connections: number; lastSeenAt: string | null }>;
}

export interface SendMessagePayload {
  conversationId: string;
  senderId: string;
  content: string;
}
