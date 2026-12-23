import { z } from "zod";

/**
 * Server configuration, validated once on first access.
 *
 * Everything secret lives here and is only ever read on the server. Nothing in
 * this module may be imported from a client component.
 */

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .optional()
  .transform((v) => v === "true" || v === "1");

/** A value pasted by hand: surrounding spaces don't count, and nothing but spaces means "not set". */
const pasted = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    APP_URL: z.string().url().default("http://localhost:3000"),
    APP_SECRET: z.string().min(32, "APP_SECRET must be at least 32 characters"),

    // WhatsApp Business Platform (Cloud API)
    // cloud: INVTRA's own WhatsApp number (Cloud API). off: not connected — hosts send from their
    // own WhatsApp and INVTRA never messages anyone. mock: development only (simulated sends).
    WHATSAPP_PROVIDER: z.enum(["cloud", "off", "mock"]).default("mock"),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().optional(),
    WHATSAPP_API_VERSION: z.string().default("v23.0"),
    // Meta App id — needed only to upload the sample header image when submitting IMAGE templates.
    WHATSAPP_APP_ID: z.string().optional(),
    WHATSAPP_MAX_MPS: z.coerce.number().int().positive().default(20),

    // Object storage
    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    LOCAL_STORAGE_DIR: z.string().default("./storage"),
    S3_BUCKET: pasted,
    S3_REGION: z.string().default("auto"),
    S3_ENDPOINT: pasted,
    S3_ACCESS_KEY_ID: pasted,
    S3_SECRET_ACCESS_KEY: pasted,
    S3_FORCE_PATH_STYLE: bool,

    // Email (password resets)
    EMAIL_PROVIDER: z.enum(["console", "smtp"]).default("console"),
    SMTP_URL: z.string().optional(),
    EMAIL_FROM: z.string().default("INVTRA <contact@invtra.store>"),

    // Payments
    PAYMENT_PROVIDER: z.enum(["mock", "manual", "stripe", "tap"]).default("mock"),
    PAYMENT_CURRENCY: z.enum(["USD", "AED", "SAR", "KWD", "QAR", "BHD", "OMR"]).default("SAR"),
    STRIPE_SECRET_KEY: z.string().optional(),
    STRIPE_WEBHOOK_SECRET: z.string().optional(),
    // Tap Payments (Saudi Arabia / GCC): Apple Pay, Google Pay, mada, cards, STC Pay on Tap's hosted page.
    TAP_SECRET_KEY: z.string().optional(),
    TAP_MERCHANT_ID: z.string().optional(),
    // Shown to customers for PAYMENT_PROVIDER=manual (bank transfer details etc.).
    PAYMENT_MANUAL_INSTRUCTIONS: z.string().optional(),

    // Business identity shown in the footer and Terms (Saudi e-commerce rules require the CR number).
    LEGAL_ENTITY_NAME: z.string().optional(),
    LEGAL_CR_NUMBER: z.string().optional(),
    LEGAL_VAT_NUMBER: z.string().optional(),
    LEGAL_ADDRESS: z.string().optional(),
    // VAT (Admin → VAT): the rate in %, used to work out the VAT inside every receipt (prices include VAT).
    VAT_RATE: z.coerce.number().min(0).max(100).default(15),

    // Support chat: the "Chat with us on WhatsApp" button (digits with country code; empty hides it).
    SUPPORT_WHATSAPP: z.string().default("966557663974"),

    // Site ownership tags (Meta's is needed to verify invtra.store in Meta Business Suite).
    META_DOMAIN_VERIFICATION: z.string().optional(),
    GOOGLE_SITE_VERIFICATION: z.string().optional(),
    BING_SITE_VERIFICATION: z.string().optional(),

    // The "video for your Status" (Dashboard → event): path to the ffmpeg binary.
    FFMPEG_PATH: z.string().default("ffmpeg"),

    // Background jobs
    INLINE_WORKER: bool,
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(8),

    // Seed / bootstrap
    ADMIN_EMAIL: z.string().email().optional(),
    ADMIN_PASSWORD: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.WHATSAPP_PROVIDER === "cloud") {
      for (const key of [
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_BUSINESS_ACCOUNT_ID",
        "WHATSAPP_APP_SECRET",
        "WHATSAPP_VERIFY_TOKEN",
      ] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when WHATSAPP_PROVIDER=cloud` });
      }
    }
    if (env.STORAGE_DRIVER === "s3") {
      for (const key of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when STORAGE_DRIVER=s3` });
      }
    }
    if (env.EMAIL_PROVIDER === "smtp" && !env.SMTP_URL) {
      ctx.addIssue({ code: "custom", path: ["SMTP_URL"], message: "SMTP_URL is required when EMAIL_PROVIDER=smtp" });
    }
    if (env.PAYMENT_PROVIDER === "stripe") {
      for (const key of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when PAYMENT_PROVIDER=stripe` });
      }
    }
    if (env.PAYMENT_PROVIDER === "tap" && !env.TAP_SECRET_KEY) {
      ctx.addIssue({ code: "custom", path: ["TAP_SECRET_KEY"], message: "TAP_SECRET_KEY is required when PAYMENT_PROVIDER=tap" });
    }
  });

export type Env = z.infer<typeof schema>;

/**
 * Parse a configuration. The live site never runs in test mode: simulated WhatsApp sends become
 * "off" (hosts send from their own WhatsApp) and test payments become manual bank transfers.
 * LOCAL_TEST_MODE=true keeps the simulations for a production build on a developer's machine.
 */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  • ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid INVTRA configuration:\n${details}\nSee .env.example for every supported variable.`);
  }
  const e = parsed.data;
  if (e.NODE_ENV !== "production" || source.LOCAL_TEST_MODE === "true") return e;
  return {
    ...e,
    WHATSAPP_PROVIDER: e.WHATSAPP_PROVIDER === "mock" ? "off" : e.WHATSAPP_PROVIDER,
    PAYMENT_PROVIDER: e.PAYMENT_PROVIDER === "mock" ? "manual" : e.PAYMENT_PROVIDER,
  };
}

let cached: Env | null = null;

export function env(): Env {
  if (!cached) cached = parseEnv(process.env);
  return cached;
}

export const isProduction = () => env().NODE_ENV === "production";

/** Absolute URL on the public app origin. */
export function appUrl(path = "/"): string {
  return new URL(path, env().APP_URL).toString();
}
