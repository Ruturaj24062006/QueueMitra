import { z } from 'zod';

export const DEFAULT_AWS_REGION = 'ap-southeast-2';

const optionalUrlSchema = z
  .string()
  .trim()
  .url('Must be a valid URL')
  .optional()
  .or(z.literal('').transform(() => undefined));

const optionalNonEmptyString = z
  .string()
  .trim()
  .min(1)
  .optional()
  .or(z.literal('').transform(() => undefined));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    AWS_REGION: z.string().trim().min(1, 'AWS_REGION is required').default(DEFAULT_AWS_REGION),
    DATABASE_SECRET_ARN: optionalNonEmptyString,
    DATABASE_HOST: optionalNonEmptyString,
    DATABASE_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
    DATABASE_NAME: z.string().trim().min(1).default('queuemitra'),
    DATABASE_USER: optionalNonEmptyString,
    DATABASE_PASSWORD: optionalNonEmptyString,
    DATABASE_SSL_CA_PATH: optionalNonEmptyString,
    COGNITO_USER_POOL_ID: optionalNonEmptyString,
    COGNITO_CLIENT_ID: optionalNonEmptyString,
    API_BASE_URL: optionalUrlSchema,
    SNS_TOPIC_ARN: optionalNonEmptyString,
    WEATHER_API_BASE_URL: optionalUrlSchema,
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production' && !data.DATABASE_SECRET_ARN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_SECRET_ARN'],
        message: 'DATABASE_SECRET_ARN is required in production',
      });
    }
  });

export interface EnvConfig {
  NODE_ENV: 'development' | 'test' | 'production';
  AWS_REGION: string;
  DATABASE_SECRET_ARN?: string;
  DATABASE_HOST?: string;
  DATABASE_PORT: number;
  DATABASE_NAME: string;
  DATABASE_USER?: string;
  DATABASE_PASSWORD?: string;
  DATABASE_SSL_CA_PATH?: string;
  COGNITO_USER_POOL_ID?: string;
  COGNITO_CLIENT_ID?: string;
  API_BASE_URL?: string;
  SNS_TOPIC_ARN?: string;
  WEATHER_API_BASE_URL?: string;
}

let cachedEnv: EnvConfig | null = null;

export function loadEnv(rawEnv: Record<string, string | undefined> = process.env): EnvConfig {
  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  return parsed.data;
}

export function getEnv(): EnvConfig {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
