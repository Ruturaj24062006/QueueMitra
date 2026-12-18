export type FacilityCategory =
  | 'RATION_SHOP'
  | 'HOSPITAL'
  | 'GOVERNMENT_OFFICE'
  | 'RTO'
  | 'SERVICE_CENTER'
  | 'OTHER'
  | (string & {});

export interface ServiceCategoryItem {
  id: string;
  code: string;
  displayName: string;
  description: string | null;
  iconName: string | null;
  isActive: boolean;
}

export type FacilityApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type FacilityOperatingStatus = 'OPEN' | 'CLOSED' | 'PAUSED';

export type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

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
  hasIndoorWaiting?: boolean;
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
  hasIndoorWaiting?: boolean;
}

export interface FacilityServiceItem {
  id: string;
  facilityId: string;
  name: string;
  description: string | null;
  averageServiceMinutes: number;
  dailyCapacity: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OperatingHourEntry {
  id?: string;
  facilityId?: string;
  dayOfWeek: DayOfWeek;
  openingTime: string | null;
  closingTime: string | null;
  isClosed: boolean;
}

export interface PublicFacilitySummary {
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
  hasIndoorWaiting?: boolean;
  operatingStatus: FacilityOperatingStatus;
}

export interface PaginatedPublicFacilities {
  facilities: PublicFacilitySummary[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
