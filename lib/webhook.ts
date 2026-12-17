import crypto from 'crypto';

// Read at call time so the secret reflects the current environment
// (env can be set after this module is imported, e.g. in tests).
function getWebhookSecret(): string {
  return process.env.SOLPAY_WEBHOOK_SECRET ?? '';
}

/**
 * Sign a webhook payload with HMAC-SHA256.
 * Format: t=<timestamp>,v1=<hex-signature>  (same as Stripe)
 */
export function signWebhookPayload(
  payload: string,
  timestamp: number = Math.floor(Date.now() / 1000)
): string {
  const secret = getWebhookSecret();
  if (!secret) {
    console.warn('[Webhook] SOLPAY_WEBHOOK_SECRET not set');
    return `t=${timestamp},v1=unsigned`;
  }
  const signed = `${timestamp}.${payload}`;
  const hex = crypto
    .createHmac('sha256', secret)
    .update(signed, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${hex}`;
}

/**
 * Verify a webhook from SolPay in your own merchant backend.
 * Returns true only if signature is valid AND timestamp is within 5 minutes.
 */
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null | undefined,
  toleranceSeconds = 300
): boolean {
  const secret = getWebhookSecret();
  if (!secret || !header) return false;

  const parts = Object.fromEntries(
    header.split(',').map((part) => part.split('=') as [string, string])
  );
  const timestamp   = parseInt(parts['t'] ?? '0', 10);
  const receivedSig = parts['v1'] ?? '';

  if (!timestamp || !receivedSig) return false;

  const age = Math.floor(Date.now() / 1000) - timestamp;
  if (Math.abs(age) > toleranceSeconds) return false;

  const signed   = `${timestamp}.${rawBody}`;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(signed, 'utf8')
    .digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(receivedSig, 'hex'),
      Buffer.from(expected, 'hex')
    );
  } catch {
    return false; // mismatched buffer lengths = invalid sig
  }
}

export interface PaymentWebhookPayload {
  signature:  string;
  amount:     number;
  token:      string;
  fromWallet: string;
  toWallet:   string;
  label:      string;
  orderId:    string | null;
  timestamp:  number;
}

/**
 * POST a signed payment-confirmed event to MERCHANT_WEBHOOK_URL (if set).
 * Called server-side only after the payment has been verified on-chain.
 * Never throws: delivery failures are logged, not surfaced to the buyer.
 */
export async function deliverPaymentWebhook(
  payload: PaymentWebhookPayload
): Promise<void> {
  const webhookUrl = process.env.MERCHANT_WEBHOOK_URL;
  if (!webhookUrl) return;

  const body = JSON.stringify(payload);
  const ts   = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(webhookUrl, {
      method:  'POST',
      headers: {
        'Content-Type':       'application/json',
        'x-solpay-signature': signWebhookPayload(body, ts),
        'x-solpay-timestamp': String(ts),
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error('[Webhook] Delivery failed:', res.status);
  } catch (err) {
    console.error('[Webhook] Delivery error:', err);
  }
}
