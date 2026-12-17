import type { Connection, ParsedTransactionWithMeta, PublicKey } from '@solana/web3.js';
import { getMintAddress, toTokenUnits } from './spl';
import { solToLamports } from './solana';

export interface ExpectedPayment {
  /** Buyer wallet. Omit for QR payments, where the buyer isn't known up front:
   *  the transaction's fee payer is then treated as the buyer. */
  fromWallet?: string;
  toWallet:    string;
  amount:      number;
  token:       string;
  /** Solana Pay reference key that must be one of the transaction's accounts. */
  reference?:  string;
}

/**
 * - ok:        the transaction pays at least `amount` of `token` from the payer to `toWallet`
 * - mismatch:  the transaction exists but does not match the expected payment
 * - not_found: the RPC has not returned the parsed transaction yet (retry later)
 */
export type PaymentCheck = 'ok' | 'mismatch' | 'not_found';

/**
 * Check a parsed on-chain transaction against the payment the client claims
 * it represents, so the recorded amount/token/wallets can't be spoofed.
 */
export function checkPayment(
  tx: ParsedTransactionWithMeta,
  expected: ExpectedPayment,
  network: string
): PaymentCheck {
  const { meta } = tx;
  if (!meta || meta.err) return 'mismatch';
  if (!(expected.amount > 0)) return 'mismatch';

  const keys = tx.transaction.message.accountKeys;
  if (
    expected.reference &&
    !keys.some((k) => k.pubkey.toBase58() === expected.reference)
  ) {
    return 'mismatch';
  }

  const payer = expected.fromWallet ?? getPayer(tx);
  const payerSigned = keys.some(
    (k) => k.signer && k.pubkey.toBase58() === payer
  );
  if (!payer || !payerSigned) return 'mismatch';

  if (expected.token === 'SOL') {
    const idx = keys.findIndex((k) => k.pubkey.toBase58() === expected.toWallet);
    if (idx < 0) return 'mismatch';
    const received = meta.postBalances[idx] - meta.preBalances[idx];
    return received >= solToLamports(expected.amount) ? 'ok' : 'mismatch';
  }

  let mint: string;
  try {
    mint = getMintAddress(expected.token, network).toBase58();
  } catch {
    return 'mismatch'; // unsupported token
  }

  const sumFor = (balances: typeof meta.postTokenBalances) =>
    (balances ?? [])
      .filter((b) => b.mint === mint && b.owner === expected.toWallet)
      .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), BigInt(0));

  const received = sumFor(meta.postTokenBalances) - sumFor(meta.preTokenBalances);
  return received >= toTokenUnits(expected.amount, expected.token) ? 'ok' : 'mismatch';
}

/** The transaction's fee payer (first account, always a signer). */
export function getPayer(tx: ParsedTransactionWithMeta): string | null {
  const first = tx.transaction.message.accountKeys[0];
  return first?.signer ? first.pubkey.toBase58() : null;
}

export async function verifyOnChainPayment(
  connection: Connection,
  signature: string,
  expected: ExpectedPayment,
  network: string
): Promise<{ check: PaymentCheck; payer: string | null }> {
  const tx = await connection.getParsedTransaction(signature, {
    commitment: 'confirmed',
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) return { check: 'not_found', payer: null };
  return {
    check: checkPayment(tx, expected, network),
    payer: expected.fromWallet ?? getPayer(tx),
  };
}

/**
 * Find the transaction that carries a Solana Pay reference key.
 * Prefers a successful one; returns null if none has landed yet.
 */
export async function findSignatureByReference(
  connection: Connection,
  reference: PublicKey
): Promise<string | null> {
  const sigs = await connection.getSignaturesForAddress(
    reference,
    { limit: 20 },
    'confirmed'
  );
  const hit = sigs.find((s) => !s.err) ?? sigs[0];
  return hit?.signature ?? null;
}
