require("dotenv").config();
const express = require("express");
const cors = require("cors");
const Stripe = require("stripe");

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const app = express();

// Allow browser requests from your frontend during local testing.
// Tighten this to your actual frontend origin(s) before production.
app.use(cors());

// In-memory order store — swap for a real database (Postgres, Mongo, etc.) in production
const orders = new Map();

// -----------------------------------------------------------------------
// IMPORTANT: the webhook route needs the RAW request body to verify the
// Stripe signature, so it must be registered BEFORE express.json().
// -----------------------------------------------------------------------
app.post(
  "/api/webhooks/payment",
  express.raw({ type: "application/json" }),
  (req, res) => {
    const sig = req.headers["stripe-signature"];
    let event;

    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        sig,
        process.env.STRIPE_WEBHOOK_SECRET
      );
    } catch (err) {
      console.error("Webhook signature verification failed:", err.message);
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    // Only trust the payload after signature verification above.
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const orderId = session.client_reference_id || session.metadata?.orderId;
        if (orderId) {
          orders.set(orderId, {
            status: "SUCCESS",
            sessionId: session.id,
            amountTotal: session.amount_total,
            updatedAt: new Date().toISOString(),
          });
          console.log(`Order ${orderId} marked SUCCESS`);
        }
        break;
      }
      case "checkout.session.async_payment_failed":
      case "payment_intent.payment_failed": {
        const obj = event.data.object;
        const orderId = obj.client_reference_id || obj.metadata?.orderId;
        if (orderId) {
          orders.set(orderId, {
            status: "FAILED",
            updatedAt: new Date().toISOString(),
          });
          console.log(`Order ${orderId} marked FAILED`);
        }
        break;
      }
      default:
        // Unhandled event types are fine to ignore
        break;
    }

    // Always acknowledge receipt quickly so Stripe doesn't retry unnecessarily
    res.json({ received: true });
  }
);

// Normal JSON body parsing for everything else
app.use(express.json());

// -----------------------------------------------------------------------
// Create a checkout session for a given order
// -----------------------------------------------------------------------
app.post("/api/create-checkout-session", async (req, res) => {
  try {
    const { orderId, amount, currency, productName, successUrl, cancelUrl } = req.body;

    if (!orderId || !amount || !productName || !successUrl || !cancelUrl) {
      return res.status(400).json({ error: "Missing required order fields" });
    }

    orders.set(orderId, { status: "PENDING", createdAt: new Date().toISOString() });

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          price_data: {
            currency: currency || "usd",
            product_data: { name: productName },
            unit_amount: amount, // amount in cents, e.g. 700 = $7.00
          },
          quantity: 1,
        },
      ],
      client_reference_id: orderId,
      metadata: { orderId },
      success_url: successUrl,
      cancel_url: cancelUrl,
    });

    res.json({ checkoutUrl: session.url, sessionId: session.id });
  } catch (err) {
    console.error("Error creating checkout session:", err.message);
    res.status(500).json({ error: "Failed to create checkout session" });
  }
});

// -----------------------------------------------------------------------
// Poll order status (the client app calls this after redirect / on resume)
// -----------------------------------------------------------------------
app.get("/api/orders/:orderId/status", (req, res) => {
  const order = orders.get(req.params.orderId);
  if (!order) return res.status(404).json({ error: "Order not found" });
  res.json(order);
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Payment backend running on port ${PORT}`));
