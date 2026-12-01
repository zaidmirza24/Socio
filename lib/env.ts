import { z } from "zod";

/**
 * Supabase keys: the new `sb_secret_...` / `sb_publishable_...` keys are preferred. The legacy
 * JWT `service_role` / `anon` keys (deprecated by Supabase in early 2027) are still read as a
 * fallback so a deployment keeps working while its env is switched over.
 */
export function resolveSupabaseSecretKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || undefined;
}

export function resolveSupabasePublishableKey(): string | undefined {
  // Literal NEXT_PUBLIC_ references so Next.js inlines them into the browser bundle.
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || undefined
  );
}

const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: z.string({
    required_error: "SUPABASE_SECRET_KEY is required (or the legacy SUPABASE_SERVICE_ROLE_KEY)",
  }).min(1, "SUPABASE_SECRET_KEY is required (or the legacy SUPABASE_SERVICE_ROLE_KEY)"),
  // Only Apify is implemented; anything else fails fast at startup instead of at first run.
  ACTIVE_SCRAPER_PROVIDER: z.enum(["apify"]).default("apify"),
  // Optional: the token can instead be saved (encrypted) from Settings → Integrations.
  APIFY_API_TOKEN: z.string().optional(),
  // Optional dedicated key for encrypting stored credentials (falls back to the Supabase secret key).
  // Recommended: Supabase secret keys are meant to be rotated, and rotating the encryption key
  // makes saved credentials unreadable until they are re-entered.
  SETTINGS_ENCRYPTION_KEY: z.string().min(16, "SETTINGS_ENCRYPTION_KEY must be at least 16 characters").optional(),
  // One-time token that allows creating the very first admin through /api/admin/users.
  // If unset, bootstrap via the API is disabled (create the first user in Supabase Auth instead).
  BOOTSTRAP_TOKEN: z.string().min(16, "BOOTSTRAP_TOKEN must be at least 16 characters").optional(),
  APIFY_TASK_ID: z.string().optional(),
  APIFY_ACTOR_ID: z.string().optional(),
  APIFY_INSTAGRAM_ACTOR_ID: z.string().optional(),
  APIFY_FACEBOOK_ACTOR_ID: z.string().optional(),
  APIFY_TWITTER_ACTOR_ID: z.string().optional(),
  APIFY_FACEBOOK_POST_ACTOR_ID: z.string().optional(),
  APIFY_TWITTER_POST_ACTOR_ID: z.string().optional(),
  FACEBOOK_COOKIES: z.string().optional(),
  // Optional: let Apify call us when a run ends instead of relying on the open browser tab.
  // Needs a PUBLIC https URL of this app (a deployed copy, or a tunnel while testing) and a shared
  // secret. Leave both unset locally; polling then does the job.
  APIFY_WEBHOOK_BASE_URL: z.string().url("APIFY_WEBHOOK_BASE_URL must be a valid URL").optional(),
  APIFY_WEBHOOK_SECRET: z.string().min(16, "APIFY_WEBHOOK_SECRET must be at least 16 characters").optional(),
});

const clientEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL"),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string({
    required_error: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required (or the legacy NEXT_PUBLIC_SUPABASE_ANON_KEY)",
  }).min(1, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is required (or the legacy NEXT_PUBLIC_SUPABASE_ANON_KEY)")
    // A secret key must never reach the browser bundle.
    .refine((v) => !v.startsWith("sb_secret_"), "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret key; use the publishable key"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type ClientEnv = z.infer<typeof clientEnvSchema>;

/**
 * Validates and returns server-side environment variables.
 * Throws a descriptive error if any required variables are missing or invalid.
 */
export function getServerEnv(): ServerEnv {
  const result = serverEnvSchema.safeParse({
    SUPABASE_SECRET_KEY: resolveSupabaseSecretKey(),
    ACTIVE_SCRAPER_PROVIDER: process.env.ACTIVE_SCRAPER_PROVIDER,
    APIFY_API_TOKEN: process.env.APIFY_API_TOKEN,
    SETTINGS_ENCRYPTION_KEY: process.env.SETTINGS_ENCRYPTION_KEY || undefined,
    BOOTSTRAP_TOKEN: process.env.BOOTSTRAP_TOKEN || undefined,
    APIFY_TASK_ID: process.env.APIFY_TASK_ID,
    APIFY_ACTOR_ID: process.env.APIFY_ACTOR_ID,
    APIFY_INSTAGRAM_ACTOR_ID: process.env.APIFY_INSTAGRAM_ACTOR_ID,
    APIFY_FACEBOOK_ACTOR_ID: process.env.APIFY_FACEBOOK_ACTOR_ID,
    APIFY_TWITTER_ACTOR_ID: process.env.APIFY_TWITTER_ACTOR_ID,
    APIFY_FACEBOOK_POST_ACTOR_ID: process.env.APIFY_FACEBOOK_POST_ACTOR_ID,
    APIFY_TWITTER_POST_ACTOR_ID: process.env.APIFY_TWITTER_POST_ACTOR_ID,
    FACEBOOK_COOKIES: process.env.FACEBOOK_COOKIES,
    APIFY_WEBHOOK_BASE_URL: process.env.APIFY_WEBHOOK_BASE_URL || undefined,
    APIFY_WEBHOOK_SECRET: process.env.APIFY_WEBHOOK_SECRET || undefined,
  });

  if (!result.success) {
    const errorDetails = result.error.errors
      .map((e) => `[${e.path.join(".")}]: ${e.message}`)
      .join(", ");
    throw new Error(`Server environment validation failed: ${errorDetails}`);
  }

  return result.data;
}

/**
 * Validates and returns client-safe environment variables.
 */
export function getClientEnv(): ClientEnv {
  const result = clientEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: resolveSupabasePublishableKey(),
  });

  if (!result.success) {
    const errorDetails = result.error.errors
      .map((e) => `[${e.path.join(".")}]: ${e.message}`)
      .join(", ");
    throw new Error(`Client environment validation failed: ${errorDetails}`);
  }

  return result.data;
}
