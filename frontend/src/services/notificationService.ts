import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  notificationType: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface PaginatedNotificationsResponse {
  notifications: NotificationItem[];
  unreadCount: number;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const notificationService = {
  async list(page = 1, limit = 15): Promise<PaginatedNotificationsResponse> {
    const res = await apiClient.get<ApiEnvelope<PaginatedNotificationsResponse>>(
      '/api/notifications',
      { params: { page, limit } }
    );
    return res.data.data;
  },

  async getUnreadCount(): Promise<number> {
    const res = await apiClient.get<ApiEnvelope<{ unreadCount: number }>>(
      '/api/notifications/unread-count'
    );
    return res.data.data.unreadCount;
  },

  async markAsRead(notificationId: string): Promise<NotificationItem> {
    const res = await apiClient.patch<ApiEnvelope<NotificationItem>>(
      `/api/notifications/${notificationId}/read`
    );
    return res.data.data;
  },

  async markAllAsRead(): Promise<void> {
    await apiClient.patch('/api/notifications/read-all');
  },
};
