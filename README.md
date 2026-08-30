# Wellness App — Payment Backend (Stripe)

This is a standalone backend service. It cannot run inside the Claude artifact
sandbox — the artifact is browser-only with no server, database, or secret
storage. Deploy this separately (Render, Railway, Fly.io, a VPS, etc.), then
point your app's payment button at it.

## 1. Setup

```bash
npm install
cp .env.example .env
# edit .env and fill in your real Stripe keys
npm run dev
```

## 2. Get your Stripe credentials

1. Create a Stripe account at https://dashboard.stripe.com
2. Dashboard → Developers → API keys → copy the **Secret key** (starts with
   `sk_test_...` in test mode) into `STRIPE_SECRET_KEY`
3. To get the webhook secret locally, install the Stripe CLI and run:
   ```bash
   stripe listen --forward-to localhost:4000/api/webhooks/payment
   ```
   It prints a `whsec_...` value — put that in `STRIPE_WEBHOOK_SECRET`.
4. For a deployed server, instead go to Dashboard → Developers → Webhooks →
   "Add endpoint", enter `https://your-domain.com/api/webhooks/payment`,
   subscribe to `checkout.session.completed` and
   `checkout.session.async_payment_failed`, then copy the signing secret shown.

## 3. Endpoints

### `POST /api/create-checkout-session`
Request body:
```json
{
  "orderId": "order_123",
  "amount": 700,
  "currency": "usd",
  "productName": "Skincare unlock",
  "successUrl": "https://yourapp.com/payment-success?orderId=order_123",
  "cancelUrl": "https://yourapp.com/payment-cancelled"
}
```
Response:
```json
{ "checkoutUrl": "https://checkout.stripe.com/c/pay/...", "sessionId": "cs_..." }
```
`amount` is in the smallest currency unit (cents) — `700` = $7.00.

### `POST /api/webhooks/payment`
Called only by Stripe, not by your app. Verifies the signature, then marks
the order SUCCESS or FAILED in the store.

### `GET /api/orders/:orderId/status`
Your app calls this after the user returns from checkout to confirm the
final status, since the webhook is the source of truth (not the redirect).

## 4. Client-side integration

In your app, replace the mock "Pay" button handler with:

```js
async function startPayment() {
  const orderId = crypto.randomUUID();
  const res = await fetch("https://your-backend.com/api/create-checkout-session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      orderId,
      amount: 700,
      currency: "usd",
      productName: "Skincare unlock",
      successUrl: "https://yourapp.com/payment-success?orderId=" + orderId,
      cancelUrl: "https://yourapp.com/payment-cancelled",
    }),
  });
  const { checkoutUrl } = await res.json();

  // Web: window.location.href = checkoutUrl
  // React Native: Linking.openURL(checkoutUrl) or expo-web-browser openBrowserAsync
  // Native iOS/Android: open in SFSafariViewController / Chrome Custom Tabs
  window.location.href = checkoutUrl;
}
```

After the redirect back to `successUrl`, poll
`GET /api/orders/:orderId/status` (or refresh once) to confirm `"SUCCESS"`
before unlocking the feature client-side — never unlock based on the
redirect alone, since that URL can be hit without a real payment.

## 5. Replace the in-memory store

`orders` is a `Map()` for demo purposes — it resets on every server restart
and won't work across multiple server instances. Before production, swap it
for a real database (Postgres, MySQL, MongoDB, etc.) keyed by `orderId`.

## 6. Going to production

1. Fully test in Stripe test mode using [test cards](https://stripe.com/docs/testing)
   like `4242 4242 4242 4242`.
2. Confirm the webhook fires and updates order status correctly.
3. Swap `sk_test_...` for `sk_live_...` and re-register the webhook endpoint
   in live mode (test and live webhooks are separate).
4. Never expose `STRIPE_SECRET_KEY` or `STRIPE_WEBHOOK_SECRET` to the client
   — they must only ever live in this backend's environment variables.
