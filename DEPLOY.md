# Deploying

Vercel, from `main`. Every push to `main` builds and deploys.

## `vercel.json`, and why each line is there

```json
{
  "framework": "nextjs",
  "crons": [{ "path": "/api/agent/tick", "schedule": "0 3 * * *" }]
}
```

**`framework: "nextjs"`** — pinned in the repo rather than left to the dashboard.
This project was first imported when the repository contained only a README. With
no `package.json` to look at, Vercel detected the framework as "Other" and set the
output directory to `public`. The setting persisted, so a later push built the
Next.js app correctly and then failed with *"No Output Directory named public
found"*. The build was never the problem. Declaring it here makes the deployment
independent of a dashboard setting nobody remembers changing.

**The cron is daily, not per-minute** — minute-level schedules are not available
on the Hobby plan, and a schedule the plan rejects fails the whole deployment.
The agent does not depend on it: `/api/agent/tick` is also called by the console
on every poll, which is what advances a standing order while somebody is
watching. On a plan with minute-level crons, change the schedule to `* * * * *`
and the agent runs with no browser open at all.

**No comments in this file.** `vercel.json` is validated against a strict schema
that rejects unknown properties, including `"//"`-prefixed keys used as comments.
An earlier version of this file had two of them and every deployment failed
before the build started with:

```
schema validation failed: should NOT have additional property `//framework`
```

That is why the explanation lives in this file instead.

## Environment variables

None are required — the app runs with no configuration at all, using a simulated
gateway and keyword matching, and says so on screen. Set these in
**Project → Settings → Environment Variables** to light up the real paths:

| Variable | Effect if unset |
|---|---|
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Gateway is simulated and labelled as such |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook returns 500 rather than trusting an unverifiable request |
| `GROQ_API_KEY` | Assistant falls back to keyword matching and says so |
| `MANDATE_PRIVATE_KEY` | A keypair is generated per instance, so mandates stop verifying after a cold start |

Redeploy after adding them — environment variables are read at build and boot,
not per request.

## What a deployed instance is, honestly

Storage reports itself as **`ephemeral-tmp`**. A serverless function can only
write to `/tmp`, which is per-instance and cleared on a cold start, so the ledger
can reset between visits and two concurrent instances have two different ledgers.

That is fine for a demo and not fine for a payment system, which is why
`supabase/migrations/` exists. Apply `001_init.sql` and `002_lock_everything_down.sql`,
set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, and storage becomes durable.

## The webhook

Razorpay Dashboard → Account & Settings → Webhooks → Add:

- **URL** — `https://<your-deployment>/api/webhooks/razorpay`
- **Secret** — you choose this value; put the same string in `RAZORPAY_WEBHOOK_SECRET`
- **Events** — `payment.captured`, `payment.failed`

Webhooks cannot reach `localhost`, so this only works against a deployed URL.
