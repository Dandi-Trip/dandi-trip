"use client";

import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { CheckoutError } from "./checkout-errors";
import { useLanguage } from "./language";
import { observePaymentWallets, type PaymentWallet } from "./wallet";
import { useDevnetWallet } from "./wallet-session";

export function WalletMenu({ forFaucet = false }: { forFaucet?: boolean }) {
  const { language, text } = useLanguage();
  const { wallet, address, accounts, selectAddress, connect, disconnect } = useDevnetWallet();
  const [open, setOpen] = useState(false);
  const [wallets, setWallets] = useState<readonly PaymentWallet[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<CheckoutError>();

  useEffect(() => {
    if (open) return observePaymentWallets(setWallets);
  }, [open]);

  async function changeConnection(operation: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await operation();
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof CheckoutError ? failure : new CheckoutError(
        "지갑을 연결하지 못했어요. 다시 시도해 주세요.",
        "We couldn't connect the wallet. Try again.",
      ));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(undefined); }}>
      <DialogTrigger asChild>
        <Button variant={address ? "secondary" : "outline"} size="sm" className={forFaucet ? undefined : "header-wallet"} aria-label={address ? text("Devnet 지갑 관리", "Manage Devnet wallet") : text("지갑 연결", "Connect wallet")}>
          <Wallet aria-hidden="true" />
          <span>{address ? `${address.slice(0, 4)}…${address.slice(-4)}` : text("지갑 연결", "Connect wallet")}</span>
          {address && <span className="header-wallet-network">Devnet</span>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{address ? text("Devnet 지갑", "Devnet wallet") : text("Devnet 지갑 연결", "Connect a Devnet wallet")}</DialogTitle>
          <DialogDescription>{forFaucet
            ? text("DUSD를 받을 지갑에서 Solana Devnet을 활성화해 주세요.", "Enable Solana Devnet in the wallet that will receive DUSD.")
            : text("지갑에서 Solana Devnet을 활성화해 주세요. 결제는 테스트 DUSD만 사용합니다.", "Enable Solana Devnet in your wallet. Payments use test DUSD only.")}</DialogDescription>
        </DialogHeader>
        {address && wallet ? (
          <div className="grid gap-3">
            <div className="border border-border bg-muted p-3">
              <span className="font-semibold">{wallet.name} · Solana Devnet</span>
              <div className="break-all font-mono text-sm text-muted-foreground">{address}</div>
            </div>
            {accounts.length > 1 && <label className="grid gap-1 text-sm">
              {text("사용할 계정", "Wallet account")}
              <select className="min-w-0 border border-input bg-background p-2" value={address} onChange={(event) => selectAddress(event.target.value)}>
                {accounts.map((account) => <option value={account.address} key={account.address}>{account.label ?? account.address}</option>)}
              </select>
            </label>}
            <Button variant="outline" disabled={busy} onClick={() => { void changeConnection(disconnect); }}>{text("지갑 연결 해제", "Disconnect wallet")}</Button>
          </div>
        ) : (
          <div className="grid gap-2">
            {!wallets && <p role="status">{text("지갑을 찾고 있어요.", "Looking for wallets.")}</p>}
            {wallets?.length === 0 && <p className="text-sm">{forFaucet
              ? text("지갑 앱에서 주소를 복사해 DUSD 받기 화면에 붙여넣을 수 있어요.", "Copy the address from your wallet app and paste it on the DUSD claim screen.")
              : text("연결 가능한 Solana 지갑 확장 프로그램이 없어요. 예약 화면의 Solana Pay QR도 이용할 수 있어요.", "No compatible Solana wallet extension was found. You can also use the Solana Pay QR at checkout.")}</p>}
            {wallets?.map((candidate) => <Button key={candidate.name} variant="outline" className="justify-start" disabled={busy} onClick={() => { void changeConnection(() => connect(candidate)); }}><Wallet />{candidate.name}</Button>)}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{language === "en" ? error.english : error.message}</p>}
      </DialogContent>
    </Dialog>
  );
}
