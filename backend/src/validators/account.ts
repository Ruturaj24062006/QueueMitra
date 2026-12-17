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

export type AccountProfileInput = z.infer<typeof accountProfileSchema>;
export type PasswordChangeInput = z.infer<typeof passwordChangeSchema>;
