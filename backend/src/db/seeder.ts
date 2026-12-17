import type { PoolClient } from 'pg';
import type { FacilityCategory, UserRole } from '../types.js';

export interface SeedUser {
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
}

export interface SeedFacility {
  name: string;
  category: FacilityCategory;
  description: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude: number;
  longitude: number;
}

export interface SeedService {
  facilityName: string;
  name: string;
  description: string;
  averageServiceMinutes: number;
  dailyCapacity: number;
}

export interface SeedAssignment {
  facilityName: string;
  officerCognitoSub: string;
}

export const DEMO_USERS: readonly SeedUser[] = [
  {
    cognitoSub: 'demo-admin-001',
    fullName: 'Meera Deshmukh (Demo Admin)',
    email: 'admin.demo@queuemitra.example',
    phone: '+919000000001',
    role: 'ADMIN',
  },
  {
    cognitoSub: 'demo-officer-001',
    fullName: 'Vikram Kulkarni (Demo Officer)',
    email: 'officer1.demo@queuemitra.example',
    phone: '+919000000002',
    role: 'OFFICER',
  },
  {
    cognitoSub: 'demo-officer-002',
    fullName: 'Ananya Verma (Demo Officer)',
    email: 'officer2.demo@queuemitra.example',
    phone: '+919000000003',
    role: 'OFFICER',
  },
  {
    cognitoSub: 'demo-citizen-001',
    fullName: 'Rohan Joshi (Demo Citizen)',
    email: 'citizen1.demo@queuemitra.example',
    phone: '+919000000004',
    role: 'CITIZEN',
  },
  {
    cognitoSub: 'demo-citizen-002',
    fullName: 'Priya Nair (Demo Citizen)',
    email: 'citizen2.demo@queuemitra.example',
    phone: '+919000000005',
    role: 'CITIZEN',
  },
  {
    cognitoSub: 'demo-citizen-003',
    fullName: 'Kabir Malhotra (Demo Citizen)',
    email: 'citizen3.demo@queuemitra.example',
    phone: '+919000000006',
    role: 'CITIZEN',
  },
];

export const DEMO_FACILITIES: readonly SeedFacility[] = [
  {
    name: 'Himalayan Valley Community Clinic (Demo)',
    category: 'HOSPITAL',
    description: 'Fictional winter-ready primary healthcare and outpatient clinic.',
    address: '14 Pinecrest Road, Sector 4 (Fictional)',
    city: 'Shimla',
    state: 'Himachal Pradesh',
    postalCode: '171001',
    latitude: 31.104815,
    longitude: 77.173403,
  },
  {
    name: 'Snowline Fair Price Distribution Center (Demo)',
    category: 'RATION_SHOP',
    description: 'Fictional public grain and winter essentials distribution center.',
    address: '82 Cedar Market Lane (Fictional)',
    city: 'Dehradun',
    state: 'Uttarakhand',
    postalCode: '248001',
    latitude: 30.316495,
    longitude: 78.032192,
  },
  {
    name: 'North Ridge Transport Licensing Hub (Demo)',
    category: 'RTO',
    description: 'Fictional vehicle registration and driving license service center.',
    address: '5 Maple Civic Complex (Fictional)',
    city: 'Chandigarh',
    state: 'Chandigarh',
    postalCode: '160017',
    latitude: 30.733315,
    longitude: 76.779418,
  },
];

export const DEMO_SERVICES: readonly SeedService[] = [
  {
    facilityName: 'Himalayan Valley Community Clinic (Demo)',
    name: 'General OPD Consultation',
    description: 'Routine outpatient medical consultation.',
    averageServiceMinutes: 12,
    dailyCapacity: 80,
  },
  {
    facilityName: 'Himalayan Valley Community Clinic (Demo)',
    name: 'Winter Immunization & Pharmacy',
    description: 'Seasonal vaccination and prescription pickup.',
    averageServiceMinutes: 8,
    dailyCapacity: 100,
  },
  {
    facilityName: 'Snowline Fair Price Distribution Center (Demo)',
    name: 'Monthly Ration Card Distribution',
    description: 'Biometric verification and monthly grain allotment.',
    averageServiceMinutes: 6,
    dailyCapacity: 120,
  },
  {
    facilityName: 'North Ridge Transport Licensing Hub (Demo)',
    name: 'Driving License Renewal',
    description: 'Document verification and biometric capture for license renewal.',
    averageServiceMinutes: 15,
    dailyCapacity: 60,
  },
  {
    facilityName: 'North Ridge Transport Licensing Hub (Demo)',
    name: 'Vehicle Registration Transfer',
    description: 'Ownership transfer and smart-card processing.',
    averageServiceMinutes: 18,
    dailyCapacity: 40,
  },
];

export const DEMO_ASSIGNMENTS: readonly SeedAssignment[] = [
  {
    facilityName: 'Himalayan Valley Community Clinic (Demo)',
    officerCognitoSub: 'demo-officer-001',
  },
  {
    facilityName: 'Snowline Fair Price Distribution Center (Demo)',
    officerCognitoSub: 'demo-officer-001',
  },
  {
    facilityName: 'North Ridge Transport Licensing Hub (Demo)',
    officerCognitoSub: 'demo-officer-002',
  },
];

export interface SeedSummary {
  usersUpserted: number;
  facilitiesUpserted: number;
  servicesUpserted: number;
  assignmentsEnsured: number;
}

export async function seedDemoData(client: Pick<PoolClient, 'query'>): Promise<SeedSummary> {
  const userIdsBySub = new Map<string, string>();

  for (const user of DEMO_USERS) {
    const res = await client.query<{ id: string }>(
      `
      INSERT INTO users (cognito_sub, full_name, email, phone, role, is_active)
      VALUES ($1, $2, $3, $4, $5, TRUE)
      ON CONFLICT (cognito_sub) DO UPDATE
        SET full_name = EXCLUDED.full_name,
            email = EXCLUDED.email,
            phone = EXCLUDED.phone,
            role = EXCLUDED.role,
            is_active = TRUE
      RETURNING id
      `,
      [user.cognitoSub, user.fullName, user.email, user.phone, user.role]
    );
    userIdsBySub.set(user.cognitoSub, res.rows[0].id);
  }

  const adminId = userIdsBySub.get('demo-admin-001');
  if (!adminId) {
    throw new Error('Demo admin user was not created');
  }

  const facilityIdsByName = new Map<string, string>();
  for (const facility of DEMO_FACILITIES) {
    const res = await client.query<{ id: string }>(
      `
      INSERT INTO facilities (
        name, category, description, address, city, state, postal_code,
        latitude, longitude, approval_status, operating_status, created_by, approved_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'APPROVED', 'OPEN', $10, $10)
      ON CONFLICT (name, city) DO UPDATE
        SET category = EXCLUDED.category,
            description = EXCLUDED.description,
            address = EXCLUDED.address,
            state = EXCLUDED.state,
            postal_code = EXCLUDED.postal_code,
            latitude = EXCLUDED.latitude,
            longitude = EXCLUDED.longitude,
            approval_status = 'APPROVED',
            operating_status = 'OPEN'
      RETURNING id
      `,
      [
        facility.name,
        facility.category,
        facility.description,
        facility.address,
        facility.city,
        facility.state,
        facility.postalCode,
        facility.latitude,
        facility.longitude,
        adminId,
      ]
    );
    facilityIdsByName.set(facility.name, res.rows[0].id);
  }

  for (const service of DEMO_SERVICES) {
    const facilityId = facilityIdsByName.get(service.facilityName);
    if (!facilityId) {
      throw new Error(`Facility not found for service: ${service.name}`);
    }

    await client.query(
      `
      INSERT INTO services (
        facility_id, name, description, average_service_minutes, daily_capacity, is_active
      )
      VALUES ($1, $2, $3, $4, $5, TRUE)
      ON CONFLICT (facility_id, name) DO UPDATE
        SET description = EXCLUDED.description,
            average_service_minutes = EXCLUDED.average_service_minutes,
            daily_capacity = EXCLUDED.daily_capacity,
            is_active = TRUE
      `,
      [
        facilityId,
        service.name,
        service.description,
        service.averageServiceMinutes,
        service.dailyCapacity,
      ]
    );
  }

  for (const assignment of DEMO_ASSIGNMENTS) {
    const facilityId = facilityIdsByName.get(assignment.facilityName);
    const officerId = userIdsBySub.get(assignment.officerCognitoSub);
    if (!facilityId || !officerId) {
      throw new Error(`Invalid assignment reference: ${assignment.facilityName}`);
    }

    await client.query(
      `
      INSERT INTO facility_officers (facility_id, officer_user_id, status)
      SELECT $1, $2, 'ACTIVE'
      WHERE NOT EXISTS (
        SELECT 1 FROM facility_officers
        WHERE facility_id = $1 AND officer_user_id = $2 AND status = 'ACTIVE'
      )
      `,
      [facilityId, officerId]
    );
  }

  return {
    usersUpserted: DEMO_USERS.length,
    facilitiesUpserted: DEMO_FACILITIES.length,
    servicesUpserted: DEMO_SERVICES.length,
    assignmentsEnsured: DEMO_ASSIGNMENTS.length,
  };
}
