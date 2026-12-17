import axios from 'axios';

const TOKEN_STORAGE_KEY = 'queuemitra_auth_tokens';

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000',
  headers: {
    'Content-Type': 'application/json',
  },
});

export function getStoredIdToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { idToken?: string };
    return parsed.idToken ?? null;
  } catch {
    return null;
  }
}

export function getStoredAccessToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { accessToken?: string };
    return parsed.accessToken ?? null;
  } catch {
    return null;
  }
}

export function getStoredRefreshToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { refreshToken?: string };
    return parsed.refreshToken ?? null;
  } catch {
    return null;
  }
}

export function saveAuthTokens(tokens: unknown): void {
  sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
}

export function clearAuthTokens(): void {
  sessionStorage.removeItem(TOKEN_STORAGE_KEY);
}

apiClient.interceptors.request.use((config) => {
  const token = getStoredIdToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

async function refreshSessionIdToken(): Promise<string | null> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) return null;

  if (!refreshPromise) {
    refreshPromise = axios
      .post<{
        data?: { accessToken?: string; idToken?: string; expiresIn?: number; tokenType?: string };
      }>(`${apiClient.defaults.baseURL}/api/account/refresh`, { refreshToken })
      .then((res) => {
        const next = res.data?.data;
        if (!next?.idToken || !next?.accessToken) {
          clearAuthTokens();
          return null;
        }
        saveAuthTokens({ ...next, refreshToken });
        return next.idToken;
      })
      .catch(() => {
        clearAuthTokens();
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }

  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (!axios.isAxiosError(error) || !error.config) {
      return Promise.reject(error);
    }

    const originalRequest = error.config as typeof error.config & { _retried?: boolean };
    const url = originalRequest.url ?? '';
    const isAuthRoute =
      url.includes('/api/account/login') ||
      url.includes('/api/account/register') ||
      url.includes('/api/account/refresh');

    if (error.response?.status === 401 && !originalRequest._retried && !isAuthRoute) {
      originalRequest._retried = true;
      const newToken = await refreshSessionIdToken();
      if (newToken) {
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return apiClient(originalRequest);
      }
    }

    return Promise.reject(error);
  }
);
