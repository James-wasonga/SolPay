import { NextResponse } from 'next/server';
import { getAllTx, getTotalRevenue, getTodayRevenue } from '@/lib/db';

// Without this, Next.js prerenders this GET at build time and the dashboard
// would only ever see the build-time snapshot of transactions.
export const dynamic = 'force-dynamic';

export async function GET() {
  const [transactions, total, today] = await Promise.all([
    getAllTx(),
    getTotalRevenue(),
    getTodayRevenue(),
  ]);

  return NextResponse.json({
    transactions,
    stats: {
      total,
      today,
      count: transactions.filter((t) => t.status === 'confirmed').length,
    },
  });
}