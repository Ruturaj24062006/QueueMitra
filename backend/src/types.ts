export const USER_ROLES = ['ADMIN', 'OFFICER', 'CITIZEN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface AuthenticatedUser {
  userId: string;
  email?: string;
  role: UserRole;
  groups: UserRole[];
}

export interface ApiResponse<T = unknown> {
  success: true;
  message: string;
  data: T;
  timestamp: string;
}

export interface ApiErrorDetail {
  code: string;
  details?: unknown;
}

export interface ApiError {
  success: false;
  message: string;
  error: ApiErrorDetail;
  timestamp: string;
}

export const FACILITY_CATEGORIES = [
  'RATION_SHOP',
  'HOSPITAL',
  'GOVERNMENT_OFFICE',
  'RTO',
  'SERVICE_CENTER',
  'OTHER',
] as const;
export type FacilityCategory = (typeof FACILITY_CATEGORIES)[number] | (string & {});
export type ServiceCategory = FacilityCategory;

export type FacilityApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type FacilityOperatingStatus = 'OPEN' | 'CLOSED' | 'PAUSED';
export type FacilityStatus = FacilityApprovalStatus;

export type QueueStatus = 'OPEN' | 'PAUSED' | 'CLOSED';

export type TokenStatus =
  | 'BOOKED'
  | 'ARRIVED'
  | 'SERVING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface HealthStatus {
  service: string;
  status: 'healthy';
}
