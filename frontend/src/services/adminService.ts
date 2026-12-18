import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';
import type { ServiceCategoryItem } from '../types/facility';
import type { QueueStatus } from '../types/queue';

export interface AdminDashboardStats {
  facilities: {
    total: number;
    approved: number;
    pending: number;
    rejected: number;
  };
  officers: {
    active: number;
    pendingOrInactive: number;
  };
  queues: {
    open: number;
    paused: number;
    closed: number;
  };
  todaysTokens: number;
  dailyTokenActivity: Array<{ date: string; count: number }>;
}

export interface AdminOfficer {
  id: string;
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: string;
  isActive: boolean;
  assignedFacilitiesCount: number;
  createdAt: string;
}

export interface AdminQueueOverview {
  queueId: string;
  facilityId: string;
  facilityName: string;
  facilityCity: string;
  serviceId: string;
  serviceName: string;
  queueDate: string;
  status: QueueStatus;
  currentTokenNumber: number;
  waitingCount: number;
  completedCount: number;
  averageServiceMinutes: number;
}

export interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PaginatedAuditLogs {
  logs: AuditLogItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const adminService = {
  async getDashboard(): Promise<AdminDashboardStats> {
    const res = await apiClient.get<ApiEnvelope<AdminDashboardStats>>('/api/admin/dashboard');
    return res.data.data;
  },

  async listOfficers(status?: 'PENDING' | 'ACTIVE'): Promise<AdminOfficer[]> {
    const res = await apiClient.get<ApiEnvelope<{ officers: AdminOfficer[] }>>(
      '/api/admin/officers',
      { params: status ? { status } : undefined }
    );
    return res.data.data.officers;
  },

  async approveOfficer(officerId: string, email?: string): Promise<AdminOfficer> {
    const res = await apiClient.post<ApiEnvelope<AdminOfficer & { cognitoSyncTicket?: string }>>(
      `/api/admin/officers/${officerId}/approve`
    );
    const syncTicket = res.data.data.cognitoSyncTicket;
    if (email && syncTicket) {
      await apiClient.post('/api/admin/cognito/officers/sync-group', {
        email,
        action: 'ADD',
        syncTicket,
      });
    }
    return res.data.data;
  },

  async rejectOfficer(officerId: string, reason: string): Promise<void> {
    await apiClient.post(`/api/admin/officers/${officerId}/reject`, { reason });
  },

  async updateOfficerStatus(
    officerId: string,
    isActive: boolean,
    email?: string
  ): Promise<void> {
    const res = await apiClient.patch<ApiEnvelope<{ cognitoSyncTicket?: string }>>(
      `/api/admin/officers/${officerId}/status`,
      { isActive }
    );
    const syncTicket = res.data.data?.cognitoSyncTicket;
    if (email && syncTicket) {
      try {
        await apiClient.post('/api/admin/cognito/officers/sync-group', {
          email,
          action: isActive ? 'ADD' : 'REMOVE',
          syncTicket,
        });
      } catch {
        // DB is already source of truth via requireActiveUser()
      }
    }
  },

  async listPlatformQueues(): Promise<AdminQueueOverview[]> {
    const res = await apiClient.get<ApiEnvelope<{ queues: AdminQueueOverview[] }>>(
      '/api/admin/queues'
    );
    return res.data.data.queues;
  },

  async listAuditLogs(params?: {
    action?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedAuditLogs> {
    const res = await apiClient.get<ApiEnvelope<PaginatedAuditLogs>>(
      '/api/admin/audit-logs',
      { params }
    );
    return res.data.data;
  },

  async listCategories(): Promise<ServiceCategoryItem[]> {
    const res = await apiClient.get<ApiEnvelope<{ categories: ServiceCategoryItem[] }>>(
      '/api/admin/categories'
    );
    return res.data.data.categories;
  },

  async createCategory(payload: {
    code: string;
    displayName: string;
    description?: string;
    iconName?: string;
  }): Promise<ServiceCategoryItem> {
    const res = await apiClient.post<ApiEnvelope<ServiceCategoryItem>>(
      '/api/admin/categories',
      payload
    );
    return res.data.data;
  },

  async updateCategory(
    code: string,
    payload: {
      displayName?: string;
      description?: string | null;
      iconName?: string | null;
      isActive?: boolean;
    }
  ): Promise<ServiceCategoryItem> {
    const res = await apiClient.patch<ApiEnvelope<ServiceCategoryItem>>(
      `/api/admin/categories/${code}`,
      payload
    );
    return res.data.data;
  },

  async deactivateCategory(code: string): Promise<ServiceCategoryItem> {
    const res = await apiClient.delete<ApiEnvelope<ServiceCategoryItem>>(
      `/api/admin/categories/${code}`
    );
    return res.data.data;
  },
};
