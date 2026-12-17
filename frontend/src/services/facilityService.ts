import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';
import type {
  CreateFacilityPayload,
  Facility,
  FacilityApprovalStatus,
} from '../types/facility';

export const facilityService = {
  // Officer endpoints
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
