import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';
import type {
  CreateFacilityPayload,
  Facility,
  FacilityApprovalStatus,
  FacilityCategory,
  FacilityServiceItem,
  OperatingHourEntry,
  PaginatedPublicFacilities,
  PublicFacilitySummary,
  ServiceCategoryItem,
} from '../types/facility';

export const facilityService = {
  async listPublicCategories(): Promise<ServiceCategoryItem[]> {
    const res = await apiClient.get<ApiEnvelope<{ categories: ServiceCategoryItem[] }>>(
      '/api/public/categories'
    );
    return res.data.data.categories;
  },

  // Officer facility endpoints
  async registerFacility(payload: CreateFacilityPayload): Promise<Facility> {
    const res = await apiClient.post<ApiEnvelope<Facility>>(
      '/api/officer/facilities',
      payload
    );
    return res.data.data;
  },

  async listOfficerFacilities(): Promise<Facility[]> {
    const res = await apiClient.get<ApiEnvelope<{ facilities: Facility[] }>>(
      '/api/officer/facilities'
    );
    return res.data.data.facilities;
  },

  // Officer service endpoints
  async listFacilityServices(facilityId: string): Promise<FacilityServiceItem[]> {
    const res = await apiClient.get<ApiEnvelope<{ services: FacilityServiceItem[] }>>(
      `/api/officer/facilities/${facilityId}/services`
    );
    return res.data.data.services;
  },

  async createService(
    facilityId: string,
    payload: {
      name: string;
      description?: string;
      averageServiceMinutes: number;
      dailyCapacity: number;
    }
  ): Promise<FacilityServiceItem> {
    const res = await apiClient.post<ApiEnvelope<FacilityServiceItem>>(
      `/api/officer/facilities/${facilityId}/services`,
      payload
    );
    return res.data.data;
  },

  async updateService(
    serviceId: string,
    payload: {
      name?: string;
      description?: string | null;
      averageServiceMinutes?: number;
      dailyCapacity?: number;
      isActive?: boolean;
    }
  ): Promise<FacilityServiceItem> {
    const res = await apiClient.patch<ApiEnvelope<FacilityServiceItem>>(
      `/api/officer/services/${serviceId}`,
      payload
    );
    return res.data.data;
  },

  async deactivateService(serviceId: string): Promise<FacilityServiceItem> {
    const res = await apiClient.delete<ApiEnvelope<FacilityServiceItem>>(
      `/api/officer/services/${serviceId}`
    );
    return res.data.data;
  },

  // Officer operating hours endpoints
  async getOperatingHours(facilityId: string): Promise<OperatingHourEntry[]> {
    const res = await apiClient.get<ApiEnvelope<{ operatingHours: OperatingHourEntry[] }>>(
      `/api/officer/facilities/${facilityId}/operating-hours`
    );
    return res.data.data.operatingHours;
  },

  async saveOperatingHours(
    facilityId: string,
    hours: OperatingHourEntry[]
  ): Promise<OperatingHourEntry[]> {
    const sanitizedHours = hours.map((entry) => ({
      dayOfWeek: entry.dayOfWeek,
      isClosed: Boolean(entry.isClosed),
      openingTime: entry.isClosed
        ? null
        : entry.openingTime
          ? entry.openingTime.slice(0, 5)
          : null,
      closingTime: entry.isClosed
        ? null
        : entry.closingTime
          ? entry.closingTime.slice(0, 5)
          : null,
    }));
    const res = await apiClient.put<ApiEnvelope<{ operatingHours: OperatingHourEntry[] }>>(
      `/api/officer/facilities/${facilityId}/operating-hours`,
      { hours: sanitizedHours }
    );
    return res.data.data.operatingHours;
  },

  // Public discovery endpoints
  async listPublicFacilities(params?: {
    search?: string;
    category?: FacilityCategory | '';
    page?: number;
    limit?: number;
  }): Promise<PaginatedPublicFacilities> {
    const res = await apiClient.get<ApiEnvelope<PaginatedPublicFacilities>>(
      '/api/public/facilities',
      {
        params: {
          ...(params?.search ? { search: params.search } : {}),
          ...(params?.category ? { category: params.category } : {}),
          page: params?.page ?? 1,
          limit: params?.limit ?? 12,
        },
      }
    );
    return res.data.data;
  },

  async getPublicFacility(facilityId: string): Promise<PublicFacilitySummary> {
    const res = await apiClient.get<ApiEnvelope<PublicFacilitySummary>>(
      `/api/public/facilities/${facilityId}`
    );
    return res.data.data;
  },

  async listPublicFacilityServices(facilityId: string): Promise<FacilityServiceItem[]> {
    const res = await apiClient.get<ApiEnvelope<{ services: FacilityServiceItem[] }>>(
      `/api/public/facilities/${facilityId}/services`
    );
    return res.data.data.services;
  },

  async getPublicFacilityOperatingHours(facilityId: string): Promise<OperatingHourEntry[]> {
    const res = await apiClient.get<ApiEnvelope<{ operatingHours: OperatingHourEntry[] }>>(
      `/api/public/facilities/${facilityId}/operating-hours`
    );
    return res.data.data.operatingHours;
  },

  async findAlternativeFacilities(params: {
    serviceId: string;
    latitude?: number;
    longitude?: number;
    city?: string;
    radiusKm?: number;
    limit?: number;
  }): Promise<{
    requestedServiceName: string;
    isDistanceBased: boolean;
    alternatives: Array<{
      facilityId: string;
      facilityName: string;
      category: FacilityCategory;
      address: string;
      city: string;
      state: string;
      postalCode: string;
      serviceId: string;
      serviceName: string;
      queueId: string;
      queueStatus: string;
      approximateDistanceKm: number | null;
      distanceLabel: string;
      tokensAvailable: number;
      eta: {
        estimatedWaitRangeMinutes: { min: number; max: number } | null;
      } | null;
      explanations: string[];
    }>;
  }> {
    const res = await apiClient.get('/api/public/facilities/alternatives', { params });
    return res.data.data;
  },

  // Admin endpoints
  async listAdminFacilities(status?: FacilityApprovalStatus): Promise<Facility[]> {
    const res = await apiClient.get<ApiEnvelope<{ facilities: Facility[] }>>(
      '/api/admin/facilities',
      { params: status ? { status } : undefined }
    );
    return res.data.data.facilities;
  },

  async getAdminFacility(id: string): Promise<Facility> {
    const res = await apiClient.get<ApiEnvelope<Facility>>(`/api/admin/facilities/${id}`);
    return res.data.data;
  },

  async approveFacility(id: string): Promise<Facility> {
    const res = await apiClient.post<ApiEnvelope<Facility>>(
      `/api/admin/facilities/${id}/approve`
    );
    return res.data.data;
  },

  async rejectFacility(id: string, reason: string): Promise<Facility> {
    const res = await apiClient.post<ApiEnvelope<Facility>>(
      `/api/admin/facilities/${id}/reject`,
      { reason }
    );
    return res.data.data;
  },
};
