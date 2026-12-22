import { createEnv } from '@t3-oss/env-nextjs'
import { z } from 'zod'

// Environment configuration with type safety and validation
export const env = createEnv({
  server: {
    // Google OAuth Configuration
    GOOGLE_CLIENT_ID: z.string(),
    GOOGLE_CLIENT_SECRET: z.string(),
    GOOGLE_REDIRECT_URI: z.url(),

    // Database Configuration
    DATABASE_URL: z.url(),

    // Admin Configuration
    ADMIN_EMAILS: z
      .string()
      .transform((val) => val.split(',').map((email) => email.trim()))
      .refine((val) => val.every((email) => email.includes('@')), {
        message: 'ADMIN_EMAILS must be a comma-separated list of email addresses'
      }),

    // NoCFO Configuration
    NOCFO_API_URL: z.url().default('https://api.nocfo.io'),
    // Without a token and a slug the NoCFO integration is off
    NOCFO_API_TOKEN: z.string().optional(),
    NOCFO_BUSINESS_SLUG: z.string().optional(),
    NOCFO_WEBHOOK_USERNAME: z.string().default('kulumasiina'),
    // Without a password the webhook route answers 404
    NOCFO_WEBHOOK_PASSWORD: z.string().optional(),

    // Incomes Register (tulorekisteri) export of mileage allowances. Off without the
    // payer's business ID and a contact person.
    INCOMES_REGISTER_PAYER_ID: z
      .string()
      .regex(/^\d{7}-\d$/)
      .optional(),
    INCOMES_REGISTER_CONTACT_NAME: z.string().max(200).optional(),
    INCOMES_REGISTER_CONTACT_PHONE: z.string().max(40).optional(),
    INCOMES_REGISTER_CONTACT_EMAIL: z.email().max(70).default('rahastonhoitaja@fyysikkokilta.fi'),

    // JWT Configuration
    JWT_SECRET: z.string(),
    JWT_EXPIRY_MINUTES: z
      .string()
      .default('180')
      .transform((val) => Number.parseInt(val, 10)),

    // Environment
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    BASE_URL: z.string(),

    // Storage configuration
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    S3_ENDPOINT: z.url().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_REGION: z.string().optional(),

    // File cleanup secret
    FILE_CLEANUP_SECRET: z.string()
  },
  client: {
    NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS: z
      .string()
      .default('30')
      .transform((val) => Number.parseInt(val, 10)),
    NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE: z
      .string()
      .default('0.25')
      .transform((val) => Number.parseFloat(val)),
    NEXT_PUBLIC_PRIVACY_POLICY_URL: z
      .string()
      .default('https://drive.google.com/drive/folders/12VBoHzXG7vEYGul87egYQZ3QN_-CKpBa')
  },
  experimental__runtimeEnv: {
    NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS:
      process.env.NEXT_PUBLIC_ARCHIVED_ENTRIES_AGE_LIMIT_DAYS,
    NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE: process.env.NEXT_PUBLIC_MILEAGE_REIMBURSEMENT_RATE,
    NEXT_PUBLIC_PRIVACY_POLICY_URL: process.env.NEXT_PUBLIC_PRIVACY_POLICY_URL
  },
  emptyStringAsUndefined: true,
  skipValidation: process.env.SKIP_ENV_VALIDATION === 'true'
})
