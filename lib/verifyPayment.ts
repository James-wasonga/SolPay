import type { Connection, ParsedTransactionWithMeta } from '@solana/web3.js';
import { getMintAddress, toTokenUnits } from './spl';
import { solToLamports } from './solana';

export interface ExpectedPayment {
  fromWallet: string;
  toWallet:   string;
  amount:     number;
  token:      string;
}

/**
 * - ok:        the transaction pays at least `amount` of `token` from `fromWallet` to `toWallet`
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
  const payerSigned = keys.some(
    (k) => k.signer && k.pubkey.toBase58() === expected.fromWallet
  );
  if (!payerSigned) return 'mismatch';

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

export async function verifyOnChainPayment(
  connection: Connection,
  signature: string,
  expected: ExpectedPayment,
  network: string
): Promise<PaymentCheck> {
  const tx = await connection.getParsedTransaction(signature, {
    commitment: 'confirmed',
    maxSupportedTransactionVersion: 0,
  });
  if (!tx) return 'not_found';
  return checkPayment(tx, expected, network);
}
