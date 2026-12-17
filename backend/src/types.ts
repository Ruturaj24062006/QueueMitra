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

export type FacilityStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export type QueueStatus = 'OPEN' | 'PAUSED' | 'CLOSED';

export type TokenStatus =
  | 'BOOKED'
  | 'CHECKED_IN'
  | 'CALLED'
  | 'SERVING'
  | 'COMPLETED'
  | 'NO_SHOW'
  | 'CANCELLED';

export type ServiceCategory =
  | 'HEALTHCARE'
  | 'MUNICIPAL'
  | 'TRANSPORT'
  | 'REVENUE'
  | 'UTILITY'
  | 'OTHER';

export interface HealthStatus {
  service: string;
  status: 'healthy';
}
