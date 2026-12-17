import { Keypair, ParsedTransactionWithMeta } from '@solana/web3.js';
import { checkPayment, ExpectedPayment } from '../lib/verifyPayment';
import { MINTS } from '../lib/spl';

const buyer    = Keypair.generate().publicKey;
const merchant = Keypair.generate().publicKey;
const other    = Keypair.generate().publicKey;
const USDC     = MINTS.devnet.USDC;

function solTx(lamportsToMerchant: number, payer = buyer): ParsedTransactionWithMeta {
  return {
    slot: 1,
    transaction: {
      signatures: ['sig'],
      message: {
        accountKeys: [
          { pubkey: payer,    signer: true,  writable: true },
          { pubkey: merchant, signer: false, writable: true },
        ],
        instructions: [],
        recentBlockhash: '',
      },
    },
    meta: {
      err: null,
      fee: 5000,
      preBalances:  [10_000_000_000, 0],
      postBalances: [10_000_000_000 - lamportsToMerchant - 5000, lamportsToMerchant],
      preTokenBalances: [],
      postTokenBalances: [],
    },
  } as unknown as ParsedTransactionWithMeta;
}

function usdcTx(units: string, owner = merchant.toBase58(), mint = USDC): ParsedTransactionWithMeta {
  const tx = solTx(0);
  const bal = (amount: string) => ({
    accountIndex: 1, mint, owner,
    uiTokenAmount: { amount, decimals: 6, uiAmount: null, uiAmountString: '' },
  });
  tx.meta!.preTokenBalances  = [bal('0')];
  tx.meta!.postTokenBalances = [bal(units)];
  return tx;
}

const sol = (amount: number): ExpectedPayment => ({
  fromWallet: buyer.toBase58(), toWallet: merchant.toBase58(), amount, token: 'SOL',
});
const usdc = (amount: number): ExpectedPayment => ({ ...sol(amount), token: 'USDC' });

describe('checkPayment — SOL', () => {
  test('accepts a matching transfer', () => {
    expect(checkPayment(solTx(500_000_000), sol(0.5), 'devnet')).toBe('ok');
  });

  test('rejects an inflated amount claim', () => {
    expect(checkPayment(solTx(1_000), sol(100), 'devnet')).toBe('mismatch');
  });

  test('rejects when the claimed payer did not sign', () => {
    expect(checkPayment(solTx(500_000_000, other), sol(0.5), 'devnet')).toBe('mismatch');
  });

  test('rejects when the merchant is not in the transaction', () => {
    const exp = { ...sol(0.5), toWallet: other.toBase58() };
    expect(checkPayment(solTx(500_000_000), exp, 'devnet')).toBe('mismatch');
  });

  test('rejects a failed transaction', () => {
    const tx = solTx(500_000_000);
    tx.meta!.err = { InstructionError: [0, 'Custom'] } as never;
    expect(checkPayment(tx, sol(0.5), 'devnet')).toBe('mismatch');
  });
});

describe('checkPayment — SPL', () => {
  test('accepts a matching USDC transfer', () => {
    expect(checkPayment(usdcTx('10000000'), usdc(10), 'devnet')).toBe('ok');
  });

  test('rejects a smaller USDC transfer than claimed', () => {
    expect(checkPayment(usdcTx('1000000'), usdc(10), 'devnet')).toBe('mismatch');
  });

  test('rejects tokens of a different mint', () => {
    const fake = Keypair.generate().publicKey.toBase58();
    expect(checkPayment(usdcTx('10000000', undefined, fake), usdc(10), 'devnet')).toBe('mismatch');
  });

  test('rejects tokens sent to a different owner', () => {
    expect(checkPayment(usdcTx('10000000', other.toBase58()), usdc(10), 'devnet')).toBe('mismatch');
  });

  test('rejects SOL claimed as USDC', () => {
    expect(checkPayment(solTx(10_000_000_000 - 5000), usdc(10), 'devnet')).toBe('mismatch');
  });
});
