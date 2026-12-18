import { z } from 'zod';

export const createFacilitySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(3, 'Facility name must be at least 3 characters')
      .max(200, 'Facility name must not exceed 200 characters'),
    category: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .transform((v) => v.toUpperCase())
      .refine((v) => /^[A-Z0-9_]+$/.test(v), 'Category must be uppercase alphanumeric/underscore'),
    description: z
      .string()
      .trim()
      .max(1000, 'Description must not exceed 1000 characters')
      .optional(),
    address: z
      .string()
      .trim()
      .min(5, 'Address must be at least 5 characters')
      .max(500, 'Address must not exceed 500 characters'),
    city: z
      .string()
      .trim()
      .min(2, 'City must be at least 2 characters')
      .max(100, 'City must not exceed 100 characters'),
    state: z
      .string()
      .trim()
      .min(2, 'State must be at least 2 characters')
      .max(100, 'State must not exceed 100 characters'),
    postalCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Postal code must be a valid 6-digit Indian PIN code'),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    hasIndoorWaiting: z.boolean().optional(),
  })
  .strict();

export const rejectFacilitySchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(5, 'Rejection reason must be at least 5 characters')
      .max(500, 'Rejection reason must not exceed 500 characters'),
  })
  .strict();

export const adminFacilityStatusFilterSchema = z
  .enum(['PENDING', 'APPROVED', 'REJECTED'])
  .optional();

export type CreateFacilityInput = z.infer<typeof createFacilitySchema>;
export type RejectFacilityInput = z.infer<typeof rejectFacilitySchema>;
