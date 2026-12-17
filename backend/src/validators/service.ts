import { z } from 'zod';
import { FACILITY_CATEGORIES } from '../types.js';

export const DAYS_OF_WEEK = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const createServiceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Service name must be at least 2 characters')
      .max(150, 'Service name must not exceed 150 characters'),
    description: z
      .string()
      .trim()
      .max(1000, 'Description must not exceed 1000 characters')
      .optional(),
    averageServiceMinutes: z
      .number()
      .int('Average service duration must be a whole number')
      .positive('Average service duration must be greater than 0')
      .max(480, 'Average service duration cannot exceed 480 minutes'),
    dailyCapacity: z
      .number()
      .int('Daily capacity must be a whole number')
      .positive('Daily capacity must be greater than 0')
      .max(5000, 'Daily capacity cannot exceed 5000'),
  })
  .strict();

export const updateServiceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Service name must be at least 2 characters')
      .max(150, 'Service name must not exceed 150 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(1000, 'Description must not exceed 1000 characters')
      .nullable()
      .optional(),
    averageServiceMinutes: z
      .number()
      .int('Average service duration must be a whole number')
      .positive('Average service duration must be greater than 0')
      .max(480)
      .optional(),
    dailyCapacity: z
      .number()
      .int('Daily capacity must be a whole number')
      .positive('Daily capacity must be greater than 0')
      .max(5000)
      .optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((d) => Object.keys(d).length > 0, {
    message: 'At least one field must be provided to update a service',
  });

export const operatingHourEntrySchema = z
  .object({
    dayOfWeek: z.enum(DAYS_OF_WEEK),
    isClosed: z.boolean(),
    openingTime: z.string().regex(TIME_HH_MM_REGEX, 'Use HH:MM 24-hour format').nullable().optional(),
    closingTime: z.string().regex(TIME_HH_MM_REGEX, 'Use HH:MM 24-hour format').nullable().optional(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.isClosed) {
      return;
    }

    if (!entry.openingTime || !entry.closingTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Opening and closing times are required when the facility is open',
      });
      return;
    }

    if (entry.openingTime >= entry.closingTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Opening time must be earlier than closing time for ${entry.dayOfWeek}`,
      });
    }
  });

export const putOperatingHoursSchema = z
  .object({
    hours: z
      .array(operatingHourEntrySchema)
      .length(7, 'Weekly schedule must include all 7 days (MONDAY through SUNDAY)')
      .refine((entries) => new Set(entries.map((e) => e.dayOfWeek)).size === 7, {
        message: 'Each day of the week must appear exactly once',
      }),
  })
  .strict();

export const publicFacilitiesQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  category: z.enum(FACILITY_CATEGORIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

export type CreateServiceInput = z.infer<typeof createServiceSchema>;
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;
export type OperatingHourEntryInput = z.infer<typeof operatingHourEntrySchema>;
export type PublicFacilitiesQuery = z.infer<typeof publicFacilitiesQuerySchema>;
