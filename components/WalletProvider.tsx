'use client';

import { useMemo } from 'react';
import {
  ConnectionProvider,
  WalletProvider,
} from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { RPC_URL } from '@/lib/solana';

require('@solana/wallet-adapter-react-ui/styles.css');

// Cast providers to React.FC to resolve TypeScript React 18 JSX type conflicts
// with older @solana/wallet-adapter-react type signatures.
const SafeConnectionProvider = ConnectionProvider as React.FC<{
  endpoint: string;
  children: React.ReactNode;
}>;
const SafeWalletProvider = WalletProvider as React.FC<{
  wallets: InstanceType<typeof PhantomWalletAdapter>[];
  autoConnect: boolean;
  children: React.ReactNode;
}>;
const SafeWalletModalProvider = WalletModalProvider as React.FC<{
  children: React.ReactNode;
}>;

export function SolanaWalletProvider({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(() => [new PhantomWalletAdapter()], []);

  return (
    <SafeConnectionProvider endpoint={RPC_URL}>
      <SafeWalletProvider wallets={wallets} autoConnect>
        <SafeWalletModalProvider>{children}</SafeWalletModalProvider>
      </SafeWalletProvider>
    </SafeConnectionProvider>
  );
}
