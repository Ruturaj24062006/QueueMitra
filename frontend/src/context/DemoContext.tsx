import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from 'react';
import type { UserProfile, UserRole } from '../types/auth';
import type { Facility, FacilityServiceItem, ServiceCategoryItem } from '../types/facility';
import type { CitizenToken, ArrivalRecommendation } from '../services/citizenService';
import type { NotificationItem } from '../services/notificationService';
import type { QueueStatus, TokenStatus } from '../types/queue';

export interface DemoTokenItem extends CitizenToken {
  citizenName: string;
}

export interface DemoState {
  isDemoMode: boolean;
  demoUser: UserProfile | null;
  facilities: Facility[];
  services: FacilityServiceItem[];
  queues: Record<
    string,
    {
      queueId: string;
      serviceId: string;
      status: QueueStatus;
      currentTokenNumber: number;
      nextTokenNumber: number;
      delayMinutes?: number;
    }
  >;
  tokens: DemoTokenItem[];
  notifications: NotificationItem[];
  categories: ServiceCategoryItem[];
}

const DEMO_USERS: Record<UserRole, UserProfile> = {
  CITIZEN: {
    id: 'demo-citizen-1',
    cognitoSub: 'demo-citizen-sub',
    fullName: 'Aarav Sharma (Demo Citizen)',
    email: 'citizen.demo@queuemitra.local',
    phone: '+919816000001',
    role: 'CITIZEN',
    isActive: true,
  },
  OFFICER: {
    id: 'demo-officer-1',
    cognitoSub: 'demo-officer-sub',
    fullName: 'Priya Thakur (Demo Officer)',
    email: 'officer.demo@queuemitra.local',
    phone: '+919816000002',
    role: 'OFFICER',
    isActive: true,
  },
  ADMIN: {
    id: 'demo-admin-1',
    cognitoSub: 'demo-admin-sub',
    fullName: 'Rajesh Verma (Demo Admin)',
    email: 'admin.demo@queuemitra.local',
    phone: '+919816000003',
    role: 'ADMIN',
    isActive: true,
  },
};

function buildInitialDemoState(): DemoState {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  return {
    isDemoMode: false,
    demoUser: null,
    facilities: [
      {
        id: 'demo-fac-ration',
        name: 'Nanded Fair Price Ration Shop #4 (Demo)',
        category: 'RATION_SHOP',
        description: 'Winter subsidized grain and kerosene distribution centre with sheltered waiting.',
        address: 'Vazirabad Main Road, Sector 2',
        city: 'Nanded',
        state: 'Maharashtra',
        postalCode: '431601',
        latitude: 19.1383,
        longitude: 77.3210,
        approvalStatus: 'APPROVED',
        operatingStatus: 'OPEN',
        rejectionReason: null,
        createdBy: 'demo-officer-1',
        approvedBy: 'demo-admin-1',
        approvedAt: new Date().toISOString(),
        rejectedBy: null,
        rejectedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'demo-fac-hospital',
        name: 'Godavari Valley District Hospital (Demo)',
        category: 'HOSPITAL',
        description: 'General OPD and Winter Fever Screening with heated indoor seating.',
        address: 'Station Road',
        city: 'Nanded',
        state: 'Maharashtra',
        postalCode: '431601',
        latitude: 19.1462,
        longitude: 77.3195,
        approvalStatus: 'APPROVED',
        operatingStatus: 'OPEN',
        rejectionReason: null,
        createdBy: 'demo-officer-1',
        approvedBy: 'demo-admin-1',
        approvedAt: new Date().toISOString(),
        rejectedBy: null,
        rejectedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'demo-fac-pending',
        name: 'Kufri Municipal Seva Kendra (Demo)',
        category: 'GOVERNMENT_OFFICE',
        description: 'Pending approval for winter citizen certificate issuance.',
        address: 'NH-5 Main Chowk',
        city: 'Kufri',
        state: 'Himachal Pradesh',
        postalCode: '171012',
        latitude: 31.0979,
        longitude: 77.2678,
        approvalStatus: 'PENDING',
        operatingStatus: 'OPEN',
        rejectionReason: null,
        createdBy: 'demo-officer-1',
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    services: [
      {
        id: 'demo-svc-ration',
        facilityId: 'demo-fac-ration',
        name: 'Monthly Ration Distribution',
        description: 'Biometric & ration card grain issuance',
        averageServiceMinutes: 10,
        dailyCapacity: 40,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'demo-svc-opd',
        facilityId: 'demo-fac-hospital',
        name: 'Winter General OPD',
        description: 'Primary winter consultation',
        averageServiceMinutes: 12,
        dailyCapacity: 30,
        isActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    queues: {
      'demo-svc-ration': {
        queueId: 'demo-queue-ration',
        serviceId: 'demo-svc-ration',
        status: 'OPEN',
        currentTokenNumber: 1,
        nextTokenNumber: 3,
      },
      'demo-svc-opd': {
        queueId: 'demo-queue-opd',
        serviceId: 'demo-svc-opd',
        status: 'OPEN',
        currentTokenNumber: 0,
        nextTokenNumber: 1,
      },
    },
    tokens: [
      {
        id: 'demo-tok-1',
        queueId: 'demo-queue-ration',
        facilityId: 'demo-fac-ration',
        facilityName: 'Nanded Fair Price Ration Shop #4 (Demo)',
        facilityCity: 'Nanded',
        serviceId: 'demo-svc-ration',
        serviceName: 'Monthly Ration Distribution',
        queueDate: today,
        queueStatus: 'OPEN',
        currentTokenNumber: 1,
        citizenUserId: 'demo-citizen-other',
        citizenName: 'Meera Devi (Sample)',
        tokenNumber: 1,
        status: 'SERVING',
        bookedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
        cancelledAt: null,
        arrivedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
        servingAt: new Date(Date.now() - 4 * 60_000).toISOString(),
        completedAt: null,
      },
      {
        id: 'demo-tok-2',
        queueId: 'demo-queue-ration',
        facilityId: 'demo-fac-ration',
        facilityName: 'Nanded Fair Price Ration Shop #4 (Demo)',
        facilityCity: 'Nanded',
        serviceId: 'demo-svc-ration',
        serviceName: 'Monthly Ration Distribution',
        queueDate: today,
        queueStatus: 'OPEN',
        currentTokenNumber: 1,
        citizenUserId: 'demo-citizen-other-2',
        citizenName: 'Vikram Singh (Sample)',
        tokenNumber: 2,
        status: 'BOOKED',
        bookedAt: new Date(Date.now() - 10 * 60_000).toISOString(),
        cancelledAt: null,
        arrivedAt: null,
        servingAt: null,
        completedAt: null,
      },
    ],
    notifications: [
      {
        id: 'demo-notif-1',
        userId: 'demo-citizen-1',
        title: 'Demo Mode Active',
        message: 'Sample winter queue and weather data loaded for hackathon demonstration.',
        notificationType: 'SYSTEM',
        isRead: false,
        readAt: null,
        createdAt: new Date().toISOString(),
      },
    ],
    categories: [
      { id: 'cat-1', code: 'RATION_SHOP', displayName: 'Ration Shop', description: 'PDS & fair price shops', iconName: 'ShoppingBag', isActive: true },
      { id: 'cat-2', code: 'HOSPITAL', displayName: 'Hospital', description: 'Government clinics & OPD', iconName: 'Hospital', isActive: true },
      { id: 'cat-3', code: 'GOVERNMENT_OFFICE', displayName: 'Government Office', description: 'District & municipal offices', iconName: 'Landmark', isActive: true },
      { id: 'cat-4', code: 'RTO', displayName: 'RTO', description: 'Regional Transport Office', iconName: 'Car', isActive: true },
      { id: 'cat-5', code: 'SERVICE_CENTER', displayName: 'Service Center', description: 'Citizen Seva Kendras', iconName: 'Building2', isActive: true },
      { id: 'cat-6', code: 'OTHER', displayName: 'Other', description: 'Other public services', iconName: 'Layers', isActive: true },
    ],
  };
}

interface DemoContextValue {
  state: DemoState;
  enterDemo: (role: UserRole) => UserProfile;
  exitDemo: () => void;
  resetDemo: () => void;
  approveFacilityDemo: (facilityId: string) => void;
  rejectFacilityDemo: (facilityId: string, reason: string) => void;
  registerFacilityDemo: (input: {
    name: string;
    category: Facility['category'];
    address: string;
    city: string;
    state: string;
    postalCode: string;
    description?: string;
    hasIndoorWaiting?: boolean;
  }) => Facility;
  bookTokenDemo: (serviceId: string) => DemoTokenItem;
  cancelTokenDemo: (tokenId: string) => void;
  rejoinTokenDemo: (tokenId: string) => void;
  callNextDemo: (serviceId: string) => void;
  updateTokenStatusDemo: (tokenId: string, nextStatus: TokenStatus) => void;
  setQueueStatusDemo: (serviceId: string, status: QueueStatus) => void;
  setQueueDelayDemo: (serviceId: string, delayMinutes: number) => void;
  createCategoryDemo: (input: { code: string; displayName: string; description?: string }) => ServiceCategoryItem;
  updateCategoryDemo: (code: string, updates: { displayName?: string; isActive?: boolean }) => void;
  markNotificationReadDemo: (id: string) => void;
  getDemoArrivalRecommendation: (token: DemoTokenItem) => ArrivalRecommendation;
}

const DemoContext = createContext<DemoContextValue | undefined>(undefined);

export function DemoProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DemoState>(buildInitialDemoState);

  const enterDemo = useCallback((role: UserRole): UserProfile => {
    const profile = DEMO_USERS[role];
    setState((prev) => ({
      ...prev,
      isDemoMode: true,
      demoUser: profile,
    }));
    return profile;
  }, []);

  const exitDemo = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isDemoMode: false,
      demoUser: null,
    }));
  }, []);

  const resetDemo = useCallback(() => {
    setState(buildInitialDemoState());
  }, []);

  const approveFacilityDemo = useCallback((facilityId: string) => {
    setState((prev) => ({
      ...prev,
      facilities: prev.facilities.map((f) =>
        f.id === facilityId ? { ...f, approvalStatus: 'APPROVED', rejectionReason: null } : f
      ),
    }));
  }, []);

  const rejectFacilityDemo = useCallback((facilityId: string, reason: string) => {
    setState((prev) => ({
      ...prev,
      facilities: prev.facilities.map((f) =>
        f.id === facilityId ? { ...f, approvalStatus: 'REJECTED', rejectionReason: reason } : f
      ),
    }));
  }, []);

  const registerFacilityDemo = useCallback(
    (input: {
      name: string;
      category: Facility['category'];
      address: string;
      city: string;
      state: string;
      postalCode: string;
      description?: string;
    }) => {
      const created: Facility = {
        id: `demo-fac-${Date.now()}`,
        name: input.name,
        category: input.category,
        description: input.description ?? null,
        address: input.address,
        city: input.city,
        state: input.state,
        postalCode: input.postalCode,
        latitude: 19.1383,
        longitude: 77.3210,
        approvalStatus: 'PENDING',
        operatingStatus: 'OPEN',
        rejectionReason: null,
        createdBy: 'demo-officer-1',
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        facilities: [created, ...prev.facilities],
      }));
      return created;
    },
    []
  );

  const bookTokenDemo = useCallback(
    (serviceId: string): DemoTokenItem => {
      const svc = state.services.find((s) => s.id === serviceId);
      const fac = state.facilities.find((f) => f.id === svc?.facilityId);
      const q = state.queues[serviceId];
      if (!svc || !fac || !q) {
        throw new Error('Demo service queue not found');
      }
      if (q.status !== 'OPEN') {
        throw new Error(`Queue is currently ${q.status}`);
      }
      const tokenNumber = q.nextTokenNumber;
      const newToken: DemoTokenItem = {
        id: `demo-tok-${Date.now()}`,
        queueId: q.queueId,
        facilityId: fac.id,
        facilityName: fac.name,
        facilityCity: fac.city,
        serviceId: svc.id,
        serviceName: svc.name,
        queueDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
          new Date()
        ),
        queueStatus: q.status,
        currentTokenNumber: q.currentTokenNumber,
        citizenUserId: state.demoUser?.id ?? 'demo-citizen-1',
        citizenName: state.demoUser?.fullName ?? 'Aarav Sharma (Demo)',
        tokenNumber,
        status: 'BOOKED',
        bookedAt: new Date().toISOString(),
        cancelledAt: null,
        arrivedAt: null,
        servingAt: null,
        completedAt: null,
      };
      setState((prev) => ({
        ...prev,
        queues: {
          ...prev.queues,
          [serviceId]: { ...q, nextTokenNumber: tokenNumber + 1 },
        },
        tokens: [...prev.tokens, newToken],
        notifications: [
          {
            id: `demo-notif-${Date.now()}`,
            userId: newToken.citizenUserId,
            title: `Token #${tokenNumber} Booked (Demo)`,
            message: `Booked at ${fac.name} for ${svc.name}.`,
            notificationType: 'TOKEN_BOOKED',
            isRead: false,
            readAt: null,
            createdAt: new Date().toISOString(),
          },
          ...prev.notifications,
        ],
      }));
      return newToken;
    },
    [state]
  );

  const cancelTokenDemo = useCallback((tokenId: string) => {
    setState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === tokenId ? { ...t, status: 'CANCELLED', cancelledAt: new Date().toISOString() } : t
      ),
    }));
  }, []);

  const rejoinTokenDemo = useCallback((tokenId: string) => {
    setState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) =>
        t.id === tokenId && t.status === 'NO_SHOW'
          ? { ...t, status: 'BOOKED' as TokenStatus, arrivedAt: null, servingAt: null }
          : t
      ),
    }));
  }, []);

  const setQueueDelayDemo = useCallback((serviceId: string, delayMinutes: number) => {
    setState((prev) => {
      const q = prev.queues[serviceId];
      if (!q) return prev;
      return {
        ...prev,
        queues: {
          ...prev.queues,
          [serviceId]: { ...q, delayMinutes },
        },
      };
    });
  }, []);

  const createCategoryDemo = useCallback(
    (input: { code: string; displayName: string; description?: string }): ServiceCategoryItem => {
      const created: ServiceCategoryItem = {
        id: `demo-cat-${Date.now()}`,
        code: input.code.toUpperCase(),
        displayName: input.displayName,
        description: input.description ?? null,
        iconName: null,
        isActive: true,
      };
      setState((prev) => ({ ...prev, categories: [...prev.categories, created] }));
      return created;
    },
    []
  );

  const updateCategoryDemo = useCallback(
    (code: string, updates: { displayName?: string; isActive?: boolean }) => {
      setState((prev) => ({
        ...prev,
        categories: prev.categories.map((c) =>
          c.code === code
            ? {
                ...c,
                ...(updates.displayName !== undefined ? { displayName: updates.displayName } : {}),
                ...(updates.isActive !== undefined ? { isActive: updates.isActive } : {}),
              }
            : c
        ),
      }));
    },
    []
  );

  const callNextDemo = useCallback((serviceId: string) => {
    setState((prev) => {
      const q = prev.queues[serviceId];
      if (!q) return prev;
      const updatedTokens = prev.tokens.map((t) =>
        t.queueId === q.queueId && t.status === 'SERVING'
          ? { ...t, status: 'COMPLETED' as TokenStatus, completedAt: new Date().toISOString() }
          : t
      );
      const next = updatedTokens.find(
        (t) => t.queueId === q.queueId && (t.status === 'BOOKED' || t.status === 'ARRIVED')
      );
      if (!next) {
        return { ...prev, tokens: updatedTokens };
      }
      return {
        ...prev,
        queues: {
          ...prev.queues,
          [serviceId]: { ...q, currentTokenNumber: next.tokenNumber },
        },
        tokens: updatedTokens.map((t) =>
          t.id === next.id
            ? { ...t, status: 'SERVING' as TokenStatus, servingAt: new Date().toISOString() }
            : t.queueId === q.queueId
              ? { ...t, currentTokenNumber: next.tokenNumber }
              : t
        ),
        notifications: [
          {
            id: `demo-notif-${Date.now()}`,
            userId: next.citizenUserId,
            title: `Token #${next.tokenNumber} Called (Demo)`,
            message: 'Please proceed to the counter now.',
            notificationType: 'TOKEN_CALLED',
            isRead: false,
            readAt: null,
            createdAt: new Date().toISOString(),
          },
          ...prev.notifications,
        ],
      };
    });
  }, []);

  const updateTokenStatusDemo = useCallback((tokenId: string, nextStatus: TokenStatus) => {
    setState((prev) => ({
      ...prev,
      tokens: prev.tokens.map((t) => (t.id === tokenId ? { ...t, status: nextStatus } : t)),
    }));
  }, []);

  const setQueueStatusDemo = useCallback((serviceId: string, status: QueueStatus) => {
    setState((prev) => {
      const q = prev.queues[serviceId];
      if (!q) return prev;
      return {
        ...prev,
        queues: { ...prev.queues, [serviceId]: { ...q, status } },
      };
    });
  }, []);

  const markNotificationReadDemo = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => (n.id === id ? { ...n, isRead: true } : n)),
    }));
  }, []);

  const getDemoArrivalRecommendation = useCallback(
    (token: DemoTokenItem): ArrivalRecommendation => {
      const ahead = state.tokens.filter(
        (t) =>
          t.queueId === token.queueId &&
          t.tokenNumber < token.tokenNumber &&
          (t.status === 'BOOKED' || t.status === 'ARRIVED' || t.status === 'SERVING')
      ).length;
      const waitMin = ahead * 10;
      const min = Math.max(0, Math.round(waitMin * 0.8));
      const max = waitMin === 0 ? 0 : Math.max(min + 2, Math.round(waitMin * 1.2));
      const now = Date.now();
      const fmt = (ms: number) =>
        new Intl.DateTimeFormat('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }).format(new Date(ms));

      return {
        queueEta: {
          tokenId: token.id,
          queueId: token.queueId,
          queueStatus: token.queueStatus ?? 'OPEN',
          businessDate: token.queueDate ?? '',
          tokensAhead: ahead,
          waitingCount: ahead,
          currentlyServingTokenNumber: token.currentTokenNumber ?? 1,
          averageServiceMinutes: 10,
          historicalSampleCount: 4,
          estimatedWaitMinutes: waitMin,
          estimatedWaitRangeMinutes: { min, max },
          estimatedArrivalRange: {
            earliest: fmt(now + min * 60_000),
            latest: fmt(now + max * 60_000),
          },
          isProvisional: false,
          reason: 'Sample demo ETA calculated from local demo queue.',
          calculatedAt: new Date().toISOString(),
        },
        suggestedArrivalWindow: {
          earliest: fmt(now + Math.max(0, min - 5) * 60_000),
          latest: fmt(now + max * 60_000),
        },
        weatherAvailable: true,
        weather: {
          condition: 'Winter Fog (Demo)',
          temperatureC: 4.5,
          apparentTemperatureC: 1.5,
          windSpeedKmh: 14,
          visibilityMeters: 650,
          precipitationMm: 0.2,
          precipitationProbability: 35,
          observedAt: new Date().toISOString(),
          fetchedAt: new Date().toISOString(),
        },
        advisory:
          'Cold morning fog (feels like 1.5°C). Arrive inside the recommended window to avoid outdoor waiting.',
        advisoryFlags: ['COLD_WEATHER', 'LOW_VISIBILITY'],
        reason: 'Combined demo queue ETA with sample winter weather advisory.',
        isProvisional: false,
        lastWeatherUpdatedAt: new Date().toISOString(),
      };
    },
    [state.tokens]
  );

  return (
    <DemoContext.Provider
      value={{
        state,
        enterDemo,
        exitDemo,
        resetDemo,
        approveFacilityDemo,
        rejectFacilityDemo,
        registerFacilityDemo,
        bookTokenDemo,
        cancelTokenDemo,
        rejoinTokenDemo,
        callNextDemo,
        updateTokenStatusDemo,
        setQueueStatusDemo,
        setQueueDelayDemo,
        createCategoryDemo,
        updateCategoryDemo,
        markNotificationReadDemo,
        getDemoArrivalRecommendation,
      }}
    >
      {children}
    </DemoContext.Provider>
  );
}

export function useDemo(): DemoContextValue {
  const ctx = useContext(DemoContext);
  if (!ctx) {
    throw new Error('useDemo must be used within a DemoProvider');
  }
  return ctx;
}
