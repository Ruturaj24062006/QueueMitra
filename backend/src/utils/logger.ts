export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface LogContext {
  requestId?: string;
  userId?: string;
  [key: string]: unknown;
}

const SENSITIVE_KEYS = new Set([
  'password',
  'currentpassword',
  'newpassword',
  'token',
  'accesstoken',
  'idtoken',
  'refreshtoken',
  'authorization',
  'secret',
  'apikey',
  'otp',
  'mobilenumber',
  'phone',
]);

function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }

  if (value !== null && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactSensitive(val);
      }
    }
    return output;
  }

  return value;
}

function writeLog(level: LogLevel, message: string, context?: LogContext): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(context ? { context: redactSensitive(context) } : {}),
  };

  const serialized = JSON.stringify(entry);

  if (level === 'ERROR') {
    console.error(serialized);
  } else if (level === 'WARN') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

export const logger = {
  info: (message: string, context?: LogContext) => writeLog('INFO', message, context),
  warn: (message: string, context?: LogContext) => writeLog('WARN', message, context),
  error: (message: string, context?: LogContext) => writeLog('ERROR', message, context),
};
