import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { clearAuthTokens, getStoredIdToken } from '../services/api';
import { authService } from '../services/authService';
import { useDemo } from './DemoContext';
import type {
  LoginPayload,
  RegisterPayload,
  RegisterResponse,
  UserProfile,
  UserRole,
} from '../types/auth';

interface AuthContextValue {
  user: UserProfile | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  login: (payload: LoginPayload) => Promise<UserProfile>;
  loginDemo: (role: UserRole) => UserProfile;
  register: (payload: RegisterPayload) => Promise<RegisterResponse>;
  confirmEmail: (email: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { state: demoState, enterDemo, exitDemo } = useDemo();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refreshUser = useCallback(async () => {
    if (demoState.isDemoMode && demoState.demoUser) {
      setUser(demoState.demoUser);
      setIsLoading(false);
      return;
    }

    const token = getStoredIdToken();
    if (!token) {
      setUser(null);
      setIsLoading(false);
      return;
    }

    try {
      const profile = await authService.getMe();
      setUser(profile);
    } catch {
      clearAuthTokens();
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, [demoState.isDemoMode, demoState.demoUser]);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(
    async (payload: LoginPayload): Promise<UserProfile> => {
      exitDemo();
      await authService.login(payload);
      const profile = await authService.getMe();
      setUser(profile);
      return profile;
    },
    [exitDemo]
  );

  const loginDemo = useCallback(
    (role: UserRole): UserProfile => {
      clearAuthTokens();
      const profile = enterDemo(role);
      setUser(profile);
      setIsLoading(false);
      return profile;
    },
    [enterDemo]
  );

  const register = useCallback(async (payload: RegisterPayload): Promise<RegisterResponse> => {
    return authService.register(payload);
  }, []);

  const confirmEmail = useCallback(async (email: string, code: string): Promise<void> => {
    await authService.confirmEmail(email, code);
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    if (demoState.isDemoMode) {
      exitDemo();
      setUser(null);
      return;
    }
    await authService.logout();
    setUser(null);
  }, [demoState.isDemoMode, exitDemo]);

  const effectiveUser = demoState.isDemoMode ? demoState.demoUser : user;

  return (
    <AuthContext.Provider
      value={{
        user: effectiveUser,
        isLoading,
        isAuthenticated: Boolean(effectiveUser),
        isDemoMode: demoState.isDemoMode,
        login,
        loginDemo,
        register,
        confirmEmail,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
