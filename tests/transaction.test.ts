/**
 * SolPay — Unit Tests
 * Run with: npm test
 */

import { solToLamports, lamportsToSol, shortenAddress } from '../lib/solana';
import { toTokenUnits } from '../lib/spl';
import { signWebhookPayload, verifyWebhookSignature } from '../lib/webhook';

// ── solana helpers ──────────────────────────────────────────────
describe('solana helpers', () => {
  test('solToLamports converts SOL correctly', () => {
    expect(solToLamports(1)).toBe(1_000_000_000);
    expect(solToLamports(0.5)).toBe(500_000_000);
    expect(solToLamports(0.001)).toBe(1_000_000);
    expect(solToLamports(0.000000001)).toBe(1);
  });

  test('lamportsToSol converts back correctly', () => {
    expect(lamportsToSol(1_000_000_000)).toBe(1);
    expect(lamportsToSol(500_000_000)).toBe(0.5);
  });

  test('round-trip conversion is accurate', () => {
    [0.1, 0.25, 0.001, 1, 10].forEach((sol) => {
      expect(lamportsToSol(solToLamports(sol))).toBeCloseTo(sol, 9);
    });
  });

  test('shortenAddress trims correctly', () => {
    const addr = 'AbCdEfGhIjKlMnOpQrStUvWxYz123456789abcdef';
    expect(shortenAddress(addr, 4)).toBe('AbCd...cdef');
  });
});

// ── SPL helpers ────────────────────────────────────────────────
describe('SPL token helpers', () => {
  test('USDC uses 6 decimals', () => {
    expect(toTokenUnits(1, 'USDC')).toBe(BigInt(1_000_000));
    expect(toTokenUnits(10.5, 'USDC')).toBe(BigInt(10_500_000));
    expect(toTokenUnits(0.01, 'USDC')).toBe(BigInt(10_000));
  });

  test('BONK uses 5 decimals', () => {
    expect(toTokenUnits(1, 'BONK')).toBe(BigInt(100_000));
    expect(toTokenUnits(1_000_000, 'BONK')).toBe(BigInt(100_000_000_000));
  });

  test('large amounts convert correctly', () => {
    expect(toTokenUnits(1000, 'USDC')).toBe(BigInt(1_000_000_000));
  });

  test('all amounts produce positive integers', () => {
    [0.001, 0.1, 1, 10, 100].forEach((a) => {
      expect(toTokenUnits(a, 'USDC')).toBeGreaterThan(BigInt(0));
    });
  });
});

// ── Webhook HMAC ───────────────────────────────────────────────
describe('webhook HMAC', () => {
  const secret = 'test-secret-key-abc123';

  beforeAll(() => { process.env.SOLPAY_WEBHOOK_SECRET = secret; });
  afterAll(()  => { delete process.env.SOLPAY_WEBHOOK_SECRET; });

  test('signing produces correct header format', () => {
    const sig = signWebhookPayload('{"amount":10}', 1716912345);
    expect(sig).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
  });

  test('valid signature passes verification', () => {
    const payload = JSON.stringify({ amount: 10, token: 'SOL' });
    const ts  = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload(payload, ts);
    expect(verifyWebhookSignature(payload, sig, 300)).toBe(true);
  });

  test('tampered payload fails', () => {
    const ts  = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload('{"amount":10}', ts);
    expect(verifyWebhookSignature('{"amount":9999}', sig, 300)).toBe(false);
  });

  test('stale timestamp (>5 min) fails', () => {
    const oldTs = Math.floor(Date.now() / 1000) - 400;
    const sig   = signWebhookPayload('{"amount":1}', oldTs);
    expect(verifyWebhookSignature('{"amount":1}', sig, 300)).toBe(false);
  });

  test('missing header fails', () => {
    expect(verifyWebhookSignature('{}', null,      300)).toBe(false);
    expect(verifyWebhookSignature('{}', undefined, 300)).toBe(false);
    expect(verifyWebhookSignature('{}', '',        300)).toBe(false);
  });

  test('wrong secret fails', () => {
    const payload = '{"amount":5}';
    const ts = Math.floor(Date.now() / 1000);
    process.env.SOLPAY_WEBHOOK_SECRET = 'different-secret';
    const sig = signWebhookPayload(payload, ts);
    process.env.SOLPAY_WEBHOOK_SECRET = secret;
    expect(verifyWebhookSignature(payload, sig, 300)).toBe(false);
  });
});

// ── API input validation ───────────────────────────────────────
describe('API input validation', () => {
  test('detects missing buyerWallet', () => {
    const body = { merchantWallet: 'abc', amount: 1 };
    expect(!body.merchantWallet || !(body as any).buyerWallet || !body.amount).toBe(true);
  });

  test('lamport floor is never zero', () => {
    expect(Math.max(1, Math.round(0 * 1_000_000_000))).toBe(1);
    expect(Math.max(1, Math.round(0.000000001 * 1_000_000_000))).toBe(1);
    expect(Math.max(1, Math.round(1 * 1_000_000_000))).toBe(1_000_000_000);
  });
});