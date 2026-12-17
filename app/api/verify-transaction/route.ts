import { NextRequest, NextResponse } from 'next/server';
import { PublicKey } from '@solana/web3.js';
import { connection, NETWORK } from '@/lib/solana';
import { insertTx } from '@/lib/db';
import { getTokenPriceUSD } from '@/lib/prices';
import {
  verifyOnChainPayment,
  findSignatureByReference,
} from '@/lib/verifyPayment';
import { deliverPaymentWebhook } from '@/lib/webhook';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      amount,
      token = 'SOL',
      fromWallet,
      toWallet,
      label,
      orderId,
      reference,
    } = body;

    if (!body.signature && !reference) {
      return NextResponse.json(
        { error: 'Missing signature or reference' },
        { status: 400 }
      );
    }

    // QR (Solana Pay) flow: the client only knows the reference key it put in
    // the QR code, so look up the transaction that includes it.
    let referenceKey: PublicKey | null = null;
    if (reference) {
      try {
        referenceKey = new PublicKey(reference);
      } catch {
        return NextResponse.json({ error: 'Invalid reference' }, { status: 400 });
      }
    }
    const signature: string | null =
      body.signature ??
      (referenceKey ? await findSignatureByReference(connection, referenceKey) : null);
    if (!signature) {
      // No transaction carrying the reference has landed yet.
      return NextResponse.json({ confirmed: false, status: 'not_found' });
    }

    const result = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });

    const status = result.value[0];
    if (!status) {
      return NextResponse.json({ confirmed: false, status: 'not_found', signature });
    }
    if (status.err) {
      return NextResponse.json({
        confirmed: false,
        status:    'failed',
        error:     status.err,
        signature,
      });
    }

    const confirmationStatus = status.confirmationStatus;
    const confirmed =
      confirmationStatus === 'confirmed' ||
      confirmationStatus === 'finalized';

    // fromWallet is unknown for QR payments; the payer is read from the tx.
    if (confirmed && amount && toWallet && (fromWallet || referenceKey)) {
      const paidAmount = parseFloat(amount);

      // Don't trust the client's claim: check the on-chain transfer itself.
      const { check, payer } = await verifyOnChainPayment(
        connection,
        signature,
        {
          fromWallet,
          toWallet,
          amount:    paidAmount,
          token,
          reference: referenceKey?.toBase58(),
        },
        NETWORK
      );
      if (check === 'not_found') {
        // Parsed tx not indexed by the RPC yet — let the client keep polling.
        return NextResponse.json({ confirmed: false, status: 'pending', signature });
      }
      if (check === 'mismatch' || !payer) {
        return NextResponse.json({
          confirmed: false,
          status:    'mismatch',
          error:     'Transaction does not match the expected payment',
          signature,
        });
      }

      const price    = await getTokenPriceUSD(token);
      const usdValue = paidAmount * price;

      const isNew = await insertTx({
        signature,
        amount:      paidAmount,
        token,
        usd_value:   usdValue,
        from_wallet: payer,
        to_wallet:   toWallet,
        status:      'confirmed',
        label:       label ?? 'Payment',
        order_id:    orderId ?? null,
      });

      // Notify the merchant once per payment (repeat polls hit the dedupe).
      if (isNew) {
        await deliverPaymentWebhook({
          signature,
          amount:    paidAmount,
          token,
          fromWallet: payer,
          toWallet,
          label:     label ?? 'Payment',
          orderId:   orderId ?? null,
          timestamp: Date.now(),
        });
      }
    }

    return NextResponse.json({ confirmed, status: confirmationStatus, signature });
  } catch (err) {
    console.error('[verify-transaction]', err);
    return NextResponse.json(
      { confirmed: false, status: 'error' },
      { status: 500 }
    );
  }
}
