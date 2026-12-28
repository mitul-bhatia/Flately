import { Server } from 'socket.io';
import { sendMessage, validateUserInMatch } from './chat.service';
import { ClientToServerEvents, ServerToClientEvents, SendMessagePayload } from '../../types/socket';
import { AuthenticatedSocket } from '../../middlewares/socket-auth.middleware';
import { markOffline, markOnline, touchPresence } from './presence.service';

const chatSocketEvents = {
  joinCanonical: 'joinRoom',
  joinAlias: 'join',
  sendCanonical: 'sendMessage',
  sendAlias: 'send_message',
  messageCanonical: 'message',
  messageAlias: 'new_message',
  typing: 'typing',
  presenceQuery: 'presence',
  presenceResult: 'presence:state',
} as const;

function safeHandler(
  socket: AuthenticatedSocket,
  handler: (...args: any[]) => Promise<void>
): (...args: any[]) => void {
  return (...args) => {
    handler(...args).catch((err: Error) => {
      console.error('[Socket] Handler error:', err);
      socket.emit('error' as any, { code: 'SERVER_ERROR', message: err.message });
    });
  };
}

export default function registerChatSocket(
  io: Server<ClientToServerEvents, ServerToClientEvents>,
): void {
  io.on('connection', (socket) => {
    const authSocket = socket as AuthenticatedSocket;
    const userId = authSocket.userId;

    // Presence lives in Redis, so it is correct no matter which instance holds
    // this socket. Registration is best-effort: a Redis outage must not stop
    // chat from working.
    void markOnline(userId, socket.id).catch((error: Error) => {
      console.warn('[Presence] markOnline failed:', error.message);
    });

    const joinConversation = async (conversationId: string) => {
      const isParticipant = await validateUserInMatch(conversationId, userId);
      if (isParticipant) {
        socket.join(conversationId);
      } else {
        socket.emit('error' as any, { code: 'NOT_A_PARTICIPANT' });
      }
    };

    const handleSendMessage = async ({ conversationId, content }: SendMessagePayload) => {
      const isParticipant = await validateUserInMatch(conversationId, userId);
      if (!isParticipant) {
        socket.emit('error' as any, { code: 'NOT_A_PARTICIPANT' });
        return;
      }

      const msg = await sendMessage(conversationId, userId, content);
      const payload = {
        id: msg.id,
        senderId: msg.senderId,
        content: msg.content,
        createdAt: msg.createdAt.toISOString(),
        timestamp: msg.createdAt.toISOString(),
      };

      io.to(conversationId).emit(chatSocketEvents.messageCanonical, payload);
      io.to(conversationId).emit(chatSocketEvents.messageAlias, payload);

      void touchPresence(userId, socket.id).catch(() => undefined);
    };

    const handleTyping = async ({
      conversationId,
      isTyping,
    }: {
      conversationId: string;
      isTyping: boolean;
    }) => {
      const isParticipant = await validateUserInMatch(conversationId, userId);
      if (!isParticipant) return;

      // The Redis adapter fans this out to every instance holding a socket in
      // the room, so typing indicators work across replicas.
      socket.to(conversationId).emit(chatSocketEvents.typing as any, {
        conversationId,
        userId,
        isTyping: Boolean(isTyping),
      });

      void touchPresence(userId, socket.id).catch(() => undefined);
    };

    socket.on(chatSocketEvents.joinCanonical, safeHandler(authSocket, joinConversation));
    socket.on(chatSocketEvents.joinAlias, safeHandler(authSocket, joinConversation));

    socket.on(chatSocketEvents.sendCanonical, safeHandler(authSocket, handleSendMessage));
    socket.on(chatSocketEvents.sendAlias, safeHandler(authSocket, handleSendMessage));

    socket.on(chatSocketEvents.typing, safeHandler(authSocket, handleTyping));

    socket.on('disconnect', () => {
      void markOffline(userId, socket.id).catch((error: Error) => {
        console.warn('[Presence] markOffline failed:', error.message);
      });
    });
  });
}
