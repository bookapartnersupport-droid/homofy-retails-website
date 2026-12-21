PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_email TEXT NOT NULL,
  design_id TEXT NOT NULL,
  recipient TEXT NOT NULL,
  sender TEXT NOT NULL,
  message TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency = 'INR'),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  provider TEXT NOT NULL CHECK (provider = 'razorpay'),
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT UNIQUE,
  payment_status TEXT NOT NULL CHECK (payment_status IN (
    'pending_payment', 'paid', 'payment_failed', 'cancelled',
    'refund_pending', 'refunded', 'fulfilled'
  )),
  created_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS processed_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_email_created
  ON orders(customer_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_provider_order
  ON orders(provider_order_id);
