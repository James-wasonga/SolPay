import { NextRequest, NextResponse } from 'next/server';
import { connection, NETWORK } from '@/lib/solana';
import { insertTx } from '@/lib/db';
import { getTokenPriceUSD } from '@/lib/prices';
import { verifyOnChainPayment } from '@/lib/verifyPayment';
import { deliverPaymentWebhook } from '@/lib/webhook';

export async function POST(req: NextRequest) {
  try {
    const {
      signature,
      amount,
      token = 'SOL',
      fromWallet,
      toWallet,
      label,
      orderId,
    } = await req.json();

    if (!signature) {
      return NextResponse.json(
        { error: 'Missing signature' },
        { status: 400 }
      );
    }

    const result = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });

    const status = result.value[0];
    if (!status) {
      return NextResponse.json({ confirmed: false, status: 'not_found' });
    }
    if (status.err) {
      return NextResponse.json({
        confirmed: false,
        status:    'failed',
        error:     status.err,
      });
    }

    const confirmationStatus = status.confirmationStatus;
    const confirmed =
      confirmationStatus === 'confirmed' ||
      confirmationStatus === 'finalized';

    if (confirmed && amount && fromWallet && toWallet) {
      const paidAmount = parseFloat(amount);

      // Don't trust the client's claim: check the on-chain transfer itself.
      const check = await verifyOnChainPayment(
        connection,
        signature,
        { fromWallet, toWallet, amount: paidAmount, token },
        NETWORK
      );
      if (check === 'not_found') {
        // Parsed tx not indexed by the RPC yet — let the client keep polling.
        return NextResponse.json({ confirmed: false, status: 'pending' });
      }
      if (check === 'mismatch') {
        return NextResponse.json({
          confirmed: false,
          status:    'mismatch',
          error:     'Transaction does not match the expected payment',
        });
      }

      const price    = await getTokenPriceUSD(token);
      const usdValue = paidAmount * price;

      const isNew = await insertTx({
        signature,
        amount:      paidAmount,
        token,
        usd_value:   usdValue,
        from_wallet: fromWallet,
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
          fromWallet,
          toWallet,
          label:     label ?? 'Payment',
          orderId:   orderId ?? null,
          timestamp: Date.now(),
        });
      }
    }

    return NextResponse.json({ confirmed, status: confirmationStatus });
  } catch (err) {
    console.error('[verify-transaction]', err);
    return NextResponse.json(
      { confirmed: false, status: 'error' },
      { status: 500 }
    );
  }
}
