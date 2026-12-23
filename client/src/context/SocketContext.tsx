import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { NotificationItem } from '../services/api';
import { toastError } from '../lib/toast';

export interface ChatMessage {
  _id: string;
  from: { _id: string; fname: string; lname: string };
  channel: string;
  content: string;
  createdAt: string;
}

export interface ChatGroup {
  _id: string;
  name: string;
  createdBy: string | null;
  members: { _id: string; fname: string; lname: string }[];
}

export type GroupResult = { ok: true; group?: ChatGroup } | { ok: false; error: string };

export interface OnlineUser {
  _id: string;
  fname: string;
  lname: string;
  role: string;
}

interface SocketContextValue {
  socket: Socket | null;
  onlineUsers: OnlineUser[];
  messages: Record<string, ChatMessage[]>;
  notifications: NotificationItem[];
  unreadNotifCount: number;
  unreadCounts: Record<string, number>;
  /** Conversations with at least one unread message. */
  unreadConversations: number;
  groups: ChatGroup[];
  createGroup: (name: string, memberIds: string[]) => Promise<GroupResult>;
  updateGroup: (groupId: string, changes: { name?: string; addIds?: string[]; removeIds?: string[] }) => Promise<GroupResult>;
  leaveGroup: (groupId: string) => Promise<GroupResult>;
  /** Tell the context which conversation is on screen, or null when chat is closed. */
  setViewedChannel: (channel: string | null) => void;
  sendMessage: (channel: string, content: string) => void;
  fetchHistory: (channel: string) => void;
  clearUnread: (channel: string) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
}

const SocketContext = createContext<SocketContextValue | undefined>(undefined);

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<OnlineUser[]>([]);
  const [messages, setMessages] = useState<Record<string, ChatMessage[]>>({});
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [groups, setGroups] = useState<ChatGroup[]>([]);

  const viewedChannel = useRef<string | null>(null);
  const knownIds = useRef(new Set<string>());

  const unreadNotifCount = notifications.filter(n => !n.read).length;
  const unreadConversations = Object.values(unreadCounts).filter(n => n > 0).length;

  useEffect(() => {
    if (!user) return;

    const socket: Socket = window.__HOTELY_DEMO_IO__?.() ?? io({ withCredentials: true });
    socketRef.current = socket;

    socket.on('users:online', (users: OnlineUser[]) => {
      setOnlineUsers(users.filter(u => u._id !== user._id));
    });

    socket.on('notification:history', (notifs: NotificationItem[]) => {
      setNotifications(notifs);
    });

    socket.on('notification:new', (notif: NotificationItem) => {
      setNotifications(prev => [...prev, notif]);
    });

    socket.on('chat:error', ({ message }: { message: string }) => toastError(message));

    socket.on('chat:groups', ({ groups: list }: { groups: ChatGroup[] }) => {
      setGroups(list);
    });

    socket.on('chat:unread', ({ counts }: { counts: Record<string, number> }) => {
      setUnreadCounts(counts);
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      // History and the live feed can both deliver a message; show and count it once.
      if (knownIds.current.has(msg._id)) return;
      knownIds.current.add(msg._id);
      setMessages(prev => ({ ...prev, [msg.channel]: [...(prev[msg.channel] ?? []), msg] }));
      // Your own messages, and ones in the conversation you are looking at, are already read.
      if (msg.from._id === user._id) return;
      if (msg.channel === viewedChannel.current) {
        socket.emit('chat:read', { channel: msg.channel });
        return;
      }
      setUnreadCounts(prev => ({
        ...prev,
        [msg.channel]: (prev[msg.channel] ?? 0) + 1,
      }));
    });

    socket.on('chat:history', ({ channel, messages: msgs }: { channel: string; messages: ChatMessage[] }) => {
      msgs.forEach(m => knownIds.current.add(m._id));
      setMessages(prev => ({ ...prev, [channel]: msgs }));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user?._id]);

  const sendMessage = (channel: string, content: string) => {
    socketRef.current?.emit('chat:send', { channel, content });
  };

  const fetchHistory = (channel: string) => {
    socketRef.current?.emit('chat:history', { channel });
  };

  const groupRequest = (event: string, payload: object) =>
    new Promise<GroupResult>(resolve => {
      const socket = socketRef.current;
      if (!socket) return resolve({ ok: false, error: 'You are offline. Try again in a moment.' });
      socket.emit(event, payload, (res: GroupResult) => resolve(res));
    });
  const createGroup = (name: string, memberIds: string[]) => groupRequest('chat:group:create', { name, memberIds });
  const updateGroup = (groupId: string, changes: { name?: string; addIds?: string[]; removeIds?: string[] }) =>
    groupRequest('chat:group:update', { groupId, ...changes });
  const leaveGroup = (groupId: string) => groupRequest('chat:group:leave', { groupId });

  const setViewedChannel = (channel: string | null) => {
    viewedChannel.current = channel;
    if (!channel) return;
    socketRef.current?.emit('chat:read', { channel });
    setUnreadCounts(prev => (prev[channel] ? { ...prev, [channel]: 0 } : prev));
  };

  const clearUnread = (channel: string) => {
    socketRef.current?.emit('chat:read', { channel });
    setUnreadCounts(prev => ({ ...prev, [channel]: 0 }));
  };

  const markNotificationRead = (id: string) => {
    socketRef.current?.emit('notification:read', { id });
    setNotifications(prev => prev.map(n => n._id === id ? { ...n, read: true } : n));
  };

  const markAllNotificationsRead = () => {
    socketRef.current?.emit('notification:read-all');
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  return (
    <SocketContext.Provider value={{
      socket: socketRef.current,
      onlineUsers,
      messages,
      notifications,
      unreadNotifCount,
      unreadCounts,
      unreadConversations,
      groups,
      createGroup,
      updateGroup,
      leaveGroup,
      setViewedChannel,
      sendMessage,
      fetchHistory,
      clearUnread,
      markNotificationRead,
      markAllNotificationsRead,
    }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used within SocketProvider');
  return ctx;
}
