export type UserRole = 'ADMIN' | 'OFFICER' | 'CITIZEN';

export interface UserProfile {
  id: string;
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
}

export interface AuthTokens {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresIn: number;
  tokenType: string;
}

export interface RegisterPayload {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  accountType: 'CITIZEN' | 'OFFICER';
}

export interface RegisterResponse {
  userId: string;
  cognitoSub: string;
  role: UserRole;
  isActive: boolean;
  requiresEmailVerification: boolean;
  pendingAdminApproval: boolean;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
  timestamp: string;
}
