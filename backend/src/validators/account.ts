import { z } from 'zod';
import { USER_ROLES } from '../types.js';
import { emailSchema, indianMobileSchema, passwordSchema } from './common.js';

export const userRoleSchema = z.enum(USER_ROLES);

export const accountProfileSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(100, 'Full name must not exceed 100 characters'),
  email: emailSchema,
  mobileNumber: indianMobileSchema,
});

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: passwordSchema,
});

// Public registration only permits CITIZEN or pending OFFICER requests (never ADMIN)
export const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(150, 'Full name must not exceed 150 characters'),
  email: emailSchema,
  phone: indianMobileSchema,
  password: passwordSchema,
  accountType: z.enum(['CITIZEN', 'OFFICER']).default('CITIZEN'),
});

export const confirmEmailSchema = z.object({
  email: emailSchema,
  code: z
    .string()
    .trim()
    .min(4, 'Verification code is required')
    .max(12, 'Verification code is too long'),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
});

// Strict schema rejects role/isActive escalation attempts in profile updates
export const updateProfileSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(150, 'Full name must not exceed 150 characters')
      .optional(),
    phone: indianMobileSchema.optional(),
  })
  .strict()
  .refine((data) => data.fullName !== undefined || data.phone !== undefined, {
    message: 'At least one updatable field (fullName or phone) must be provided',
  });

export type AccountProfileInput = z.infer<typeof accountProfileSchema>;
export type PasswordChangeInput = z.infer<typeof passwordChangeSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ConfirmEmailInput = z.infer<typeof confirmEmailSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
