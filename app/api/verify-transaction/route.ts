import { NextRequest, NextResponse } from 'next/server';
import { connection } from '@/lib/solana';
import { insertTx } from '@/lib/db';
import { getTokenPriceUSD } from '@/lib/prices';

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

    if (confirmed && amount && fromWallet) {
      const price    = await getTokenPriceUSD(token);
      const usdValue = parseFloat(amount) * price;

      await insertTx({
        signature,
        amount:      parseFloat(amount),
        token,
        usd_value:   usdValue,
        from_wallet: fromWallet,
        to_wallet:   toWallet ?? 'unknown',
        status:      'confirmed',
        label:       label ?? 'Payment',
        order_id:    orderId ?? null,
      });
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
