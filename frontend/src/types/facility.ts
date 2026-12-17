export type FacilityCategory =
  | 'RATION_SHOP'
  | 'HOSPITAL'
  | 'GOVERNMENT_OFFICE'
  | 'RTO'
  | 'SERVICE_CENTER'
  | 'OTHER';

export type FacilityApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type FacilityOperatingStatus = 'OPEN' | 'CLOSED' | 'PAUSED';

export interface Facility {
  id: string;
  name: string;
  category: FacilityCategory;
  description: string | null;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  approvalStatus: FacilityApprovalStatus;
  operatingStatus: FacilityOperatingStatus;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
  accessType?: 'OWNER' | 'ASSIGNED';
}

export interface CreateFacilityPayload {
  name: string;
  category: FacilityCategory;
  description?: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude?: number;
  longitude?: number;
}
