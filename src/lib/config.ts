/**
 * Environment and merchant configuration.
 *
 * Every secret is read here and nowhere else, and each one fails loudly at the
 * point of use rather than silently becoming `undefined` and producing a
 * confusing error three layers down. A missing RAZORPAY_WEBHOOK_SECRET must
 * never quietly turn signature verification into a no-op.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(
      `Missing required environment variable ${name}. See .env.example.`,
    );
  }
  return value;
}

export const env = {
  supabaseUrl: () => required("SUPABASE_URL"),
  /** Server-side only. Never import this into a client component. */
  supabaseServiceKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  razorpayKeyId: () => required("RAZORPAY_KEY_ID"),
  razorpayKeySecret: () => required("RAZORPAY_KEY_SECRET"),
  razorpayWebhookSecret: () => required("RAZORPAY_WEBHOOK_SECRET"),
  publicBaseUrl: () =>
    process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/$/, "") ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000"),
};

/** Fail fast if someone points test-mode code at a live key. */
export function assertTestMode(): void {
  const keyId = env.razorpayKeyId();
  if (!keyId.startsWith("rzp_test_")) {
    throw new Error(
      `RAZORPAY_KEY_ID does not look like a test key (${keyId.slice(0, 9)}…). ` +
        "RaZAI refuses to run against live credentials.",
    );
  }
}

export const merchant = {
  id: "razai-demo-merchant",
  name: "Tapri Coffee Roasters",
  description: "Small-batch Indian coffee, roasted weekly.",
  currency: "INR",
  country: "IN",
  contactEmail: "merchant@example.invalid",
} as const;
