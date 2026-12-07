"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { connectPaymentWallet, disconnectPaymentWallet, observePaymentAccounts, type PaymentAccount, type PaymentWallet } from "./wallet";

type DevnetWalletSession = {
  wallet?: PaymentWallet;
  accounts: readonly PaymentAccount[];
  address: string;
  selectAddress: (address: string) => void;
  connect: (candidate: PaymentWallet) => Promise<void>;
  disconnect: () => Promise<void>;
};

const WalletSession = createContext<DevnetWalletSession | null>(null);

export function DevnetWalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<PaymentWallet>();
  const [accounts, setAccounts] = useState<readonly PaymentAccount[]>([]);
  const [selectedAddress, selectAddress] = useState("");

  useEffect(() => {
    if (wallet) return observePaymentAccounts(wallet, setAccounts);
  }, [wallet]);

  const address = accounts.find((account) => account.address === selectedAddress)?.address ?? accounts[0]?.address ?? "";

  async function connect(candidate: PaymentWallet) {
    const available = await connectPaymentWallet(candidate);
    setWallet(candidate);
    setAccounts(available);
    selectAddress(available[0]?.address ?? "");
  }

  async function disconnect() {
    if (wallet) await disconnectPaymentWallet(wallet);
    setWallet(undefined);
    setAccounts([]);
    selectAddress("");
  }

  return <WalletSession.Provider value={{ wallet, accounts, address, selectAddress, connect, disconnect }}>{children}</WalletSession.Provider>;
}

export function useDevnetWallet() {
  const session = useContext(WalletSession);
  if (!session) throw new Error("Missing Devnet wallet provider");
  return session;
}
