import {
  apiClient,
  clearAuthTokens,
  getStoredAccessToken,
  saveAuthTokens,
} from './api';
import type {
  ApiEnvelope,
  AuthTokens,
  LoginPayload,
  RegisterPayload,
  RegisterResponse,
  UserProfile,
} from '../types/auth';

export const authService = {
  async register(payload: RegisterPayload): Promise<RegisterResponse> {
    const res = await apiClient.post<ApiEnvelope<RegisterResponse>>(
      '/api/account/register',
      payload
    );
    return res.data.data;
  },

  async confirmEmail(email: string, code: string): Promise<void> {
    await apiClient.post('/api/account/confirm', { email, code });
  },

  async login(payload: LoginPayload): Promise<AuthTokens> {
    const res = await apiClient.post<ApiEnvelope<AuthTokens>>(
      '/api/account/login',
      payload
    );
    saveAuthTokens(res.data.data);
    return res.data.data;
  },

  async getMe(): Promise<UserProfile> {
    const res = await apiClient.get<ApiEnvelope<UserProfile>>('/api/account/me');
    return res.data.data;
  },

  async updateProfile(updates: {
    fullName?: string;
    phone?: string;
  }): Promise<UserProfile> {
    const res = await apiClient.patch<ApiEnvelope<UserProfile>>(
      '/api/account/me',
      updates
    );
    return res.data.data;
  },

  async forgotPassword(email: string): Promise<void> {
    await apiClient.post('/api/account/forgot-password', { email });
  },

  async resetPassword(payload: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<void> {
    await apiClient.post('/api/account/reset-password', payload);
  },

  async logout(): Promise<void> {
    const accessToken = getStoredAccessToken();
    try {
      if (accessToken) {
        await apiClient.post(
          '/api/account/logout',
          {},
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
      }
    } finally {
      clearAuthTokens();
    }
  },
};
