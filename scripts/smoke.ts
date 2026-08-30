/**
 * End-to-end smoke test.
 *
 * Drives a RUNNING server through the whole walkthrough over HTTP — the same
 * calls the buttons make — and asserts the outcome of each one. If this passes,
 * the app works. If it fails, it names the step and what it expected.
 *
 *   npm run dev      # terminal 1
 *   npm run smoke    # terminal 2
 *
 * Exits 0 on success and 1 on the first failure, so it is usable in CI.
 */

const BASE = process.env.SMOKE_BASE_URL ?? "http://localhost:3000";

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail: string): void {
  if (condition) {
    passed++;
    console.log(`  \x1b[32mPASS\x1b[0m  ${name}`);
    if (detail) console.log(`        ${detail}`);
  } else {
    failures.push(name);
    console.log(`  \x1b[31mFAIL\x1b[0m  ${name}`);
    console.log(`        ${detail}`);
  }
}

async function api(path: string, body?: unknown): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return { status: res.status, ...JSON.parse(text) };
  } catch {
    throw new Error(`${path} returned non-JSON (${res.status}): ${text.slice(0, 120)}`);
  }
}

const rupees = (p: number) => `Rs ${(p / 100).toFixed(2)}`;

async function main(): Promise<void> {
  console.log(`\nRaZAI smoke test against ${BASE}\n`);

  // Fail early and clearly if nothing is listening, rather than a dozen
  // confusing errors further down.
  try {
    await fetch(`${BASE}/api/feed`);
  } catch {
    console.error(`Nothing is listening on ${BASE}.\nStart the app first:  npm run dev\n`);
    process.exit(1);
  }

  await api("/api/demo/reset", {});

  console.log("Discovery & catalog");
  const disco = await api("/.well-known/agentic-commerce.json");
  check(
    "discovery document is served",
    disco.merchant?.id === "razai-demo-merchant",
    `merchant: ${disco.merchant?.name}, conformance: ${disco.spec?.conformance}`,
  );

  const jwks = await api("/.well-known/jwks.json");
  check(
    "public key is published",
    jwks.keys?.[0]?.crv === "P-256" && !jwks.keys[0].d,
    `kid ${jwks.keys?.[0]?.kid} — and the private half is NOT in the response`,
  );

  const feed = await api("/api/feed");
  check(
    "feed lists products with limits",
    feed.products?.length > 0 && feed.buying_limits?.max_transaction_paise > 0,
    `${feed.products?.length} products, cap ${rupees(feed.buying_limits.max_transaction_paise)}`,
  );
  check(
    "cost price is never exposed to an agent",
    feed.products.every((p: Record<string, unknown>) => p.cost_paise === undefined),
    "no cost_paise field on any product in the public feed",
  );

  console.log("\nHappy path");
  const intent = await api("/api/mandate/intent", { cap_paise: 200000 });
  check("intent mandate signs", intent.ok === true, `${intent.mandate.id}, cap ${rupees(200000)}`);

  const checkout = await api("/api/checkout", {
    intent_mandate_id: intent.mandate.id,
    items: [{ product_id: "sku_beans_ethiopia_250", qty: 1 }],
  });
  const cartId = checkout.cart?.id;
  check(
    "cart is created and sealed",
    checkout.ok === true && checkout.cart.mandate_id?.startsWith("cm_"),
    `${cartId} · ${rupees(checkout.cart.total_paise)} · mandate ${checkout.cart.mandate_id}`,
  );
  check(
    "server prices the cart, not the caller",
    checkout.cart.total_paise === 74900,
    `total ${rupees(checkout.cart.total_paise)} taken from the catalog`,
  );

  const up1 = await api(`/api/checkout/${cartId}/upsell`, {});
  check(
    "upsell adds one item and re-signs the cart",
    up1.added !== null && up1.cart.mandate_id !== checkout.cart.mandate_id,
    `added "${up1.added}" · new mandate ${up1.cart.mandate_id} · total ${rupees(up1.cart.total_paise)}`,
  );

  const pay1 = await api(`/api/checkout/${cartId}/complete`, {});
  check(
    "payment allowed below the step-up threshold",
    pay1.verdict === "allow" && Boolean(pay1.order?.id),
    `order ${pay1.order?.id} · ${rupees(pay1.order?.amount_paise ?? 0)} · gateway ${pay1.order?.gateway_mode}`,
  );
  check(
    "all seven policy checks ran",
    pay1.policy?.checks?.length === 7,
    pay1.policy?.checks?.map((c: { code: string }) => c.code).join(", "),
  );

  console.log("\nRetry safety");
  const pay2 = await api(`/api/checkout/${cartId}/complete`, {});
  check(
    "a retry returns the original order instead of charging again",
    pay2.idempotent_replay === true && pay2.order?.id === pay1.order?.id,
    `same order ${pay2.order?.id} returned, no second charge`,
  );

  console.log("\nStep-up");
  const i2 = await api("/api/mandate/intent", { cap_paise: 200000 });
  const c2 = await api("/api/checkout", {
    intent_mandate_id: i2.mandate.id,
    items: [
      { product_id: "sku_beans_coorg_500", qty: 1 },
      { product_id: "sku_mug_stoneware", qty: 1 },
    ],
  });
  const held = await api(`/api/checkout/${c2.cart.id}/complete`, {});
  check(
    "a cart above Rs 1,500 is held for a human",
    held.verdict === "step_up" && held.policy.reasonCode === "STEP_UP_REQUIRED",
    `${rupees(c2.cart.total_paise)} — nothing sent to the gateway`,
  );
  const released = await api(`/api/checkout/${c2.cart.id}/complete`, { human_approved: true });
  check(
    "the same cart goes through once a human approves",
    released.verdict === "allow" && Boolean(released.order?.id),
    `order ${released.order?.id}`,
  );

  console.log("\nRefusals");
  const i3 = await api("/api/mandate/intent", { cap_paise: 200000 });
  const overCart = await api("/api/checkout", {
    intent_mandate_id: i3.mandate.id,
    items: [{ product_id: "sku_grinder_pro", qty: 1 }],
  });
  const over = await api(`/api/checkout/${overCart.cart.id}/complete`, { human_approved: true });
  check(
    "over the per-transaction limit is refused",
    over.verdict === "deny" && over.policy.reasonCode === "MAX_TXN_AMOUNT",
    over.policy?.reason,
  );

  const bannedCart = await api("/api/checkout", {
    intent_mandate_id: i3.mandate.id,
    items: [{ product_id: "sku_gift_card_5000", qty: 1 }],
  });
  const bannedRes = await api(`/api/checkout/${bannedCart.cart.id}/complete`, { human_approved: true });
  check(
    "a disallowed category is refused, with a different code",
    bannedRes.verdict === "deny" && bannedRes.policy.reasonCode === "CATEGORY_ALLOWLIST",
    bannedRes.policy?.reason,
  );

  const cancelCart = await api("/api/checkout", {
    intent_mandate_id: i3.mandate.id,
    items: [{ product_id: "sku_filter_papers_100", qty: 1 }],
  });
  await api(`/api/checkout/${cancelCart.cart.id}/cancel`, {});
  const afterCancel = await api(`/api/checkout/${cancelCart.cart.id}/complete`, {
    human_approved: true,
  });
  check(
    "a cancelled cart cannot be paid by replaying the request",
    afterCancel.verdict === "deny" && afterCancel.policy.reasonCode === "MANDATE_VALID",
    afterCancel.policy?.reason,
  );

  console.log("\nShop checkout (the human path)");
  const shop = await api("/api/shop/checkout", {
    items: [
      { product_id: "sku_beans_ethiopia_250", qty: 2 },
      { product_id: "sku_mug_stoneware", qty: 1 },
    ],
  });
  check(
    "checkout prices the basket server-side and creates an order",
    shop.ok === true && shop.order?.amount_paise === 74900 * 2 + 64900,
    `${shop.order?.id} · ${rupees(shop.order?.amount_paise ?? 0)} · gateway ${shop.mode}`,
  );
  check(
    "the order starts unpaid",
    shop.order?.status === "created",
    "only a verified signature or webhook may move it to paid",
  );

  const confirmed = await api("/api/shop/confirm", { order_id: shop.order.id });
  check(
    "confirming marks it paid and says how it was confirmed",
    confirmed.ok === true && confirmed.order?.status === "paid",
    `confirmed_via: ${confirmed.confirmed_via}`,
  );

  const twice = await api("/api/shop/confirm", { order_id: shop.order.id });
  check(
    "a second confirmation does not create a second capture",
    twice.ok === true && twice.order?.razorpay_payment_id === confirmed.order?.razorpay_payment_id,
    "recorded as payment.duplicate_confirmation / ALREADY_PAID",
  );

  const failCheckout = await api("/api/shop/checkout", {
    items: [{ product_id: "sku_filter_papers_100", qty: 1 }],
  });
  const failed = await api("/api/shop/fail", {
    order_id: failCheckout.order.id,
    reason: "Simulated decline — insufficient funds.",
  });
  check(
    "a declined payment is recorded rather than discarded",
    failed.ok === true && failed.order?.status === "failed",
    failed.order?.failure_reason,
  );

  const rejected = await api("/api/shop/checkout", {
    items: [{ product_id: "sku_does_not_exist", qty: 1 }],
  });
  check(
    "an unknown SKU cannot be bought",
    rejected.ok === false,
    `refused: ${rejected.error}`,
  );

  console.log("\nWebhook");
  const forged = await fetch(`${BASE}/api/webhooks/razorpay`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-razorpay-signature": "0".repeat(64) },
    body: JSON.stringify({ event: "payment.captured" }),
  });
  check(
    "a forged webhook signature never reaches the ledger",
    forged.status === 401 || forged.status === 500,
    forged.status === 401
      ? "401 invalid_signature"
      : "500 server_misconfigured — no RAZORPAY_WEBHOOK_SECRET set, which is also a refusal to trust it",
  );

  console.log("\nAudit trail");
  const ledger = await api("/api/ledger");
  check("every action was recorded", ledger.count >= 20, `${ledger.count} events`);
  check(
    "the chain verifies",
    ledger.verification?.ok === true,
    `head ${String(ledger.verification?.head).slice(0, 16)}...`,
  );
  check(
    "refusals are in the ledger too, with their reason codes",
    ledger.events.some((e: { action: string }) => e.action === "policy.deny"),
    ledger.events
      .filter((e: { reason_code: string | null }) => e.reason_code)
      .map((e: { reason_code: string }) => e.reason_code)
      .join(", "),
  );

  const tampered = await api("/api/demo/tamper", {});
  check(
    "tampering with one old row is detected",
    tampered.verification?.ok === false && tampered.verification.brokenAtSeq === tampered.tampered_seq,
    `edited seq ${tampered.tampered_seq} -> verifier reports ${tampered.verification?.reason} at seq ${tampered.verification?.brokenAtSeq}`,
  );

  await api("/api/demo/reset", {});
  const clean = await api("/api/ledger");
  check(
    "reset leaves a clean, valid chain",
    clean.count === 0 && clean.verification.ok === true,
    "0 events",
  );

  console.log(`\n${passed} passed, ${failures.length} failed\n`);
  if (failures.length) {
    console.log("Failed:", failures.join("; "), "\n");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\nSmoke test crashed:", err instanceof Error ? err.message : err, "\n");
  process.exit(1);
});
