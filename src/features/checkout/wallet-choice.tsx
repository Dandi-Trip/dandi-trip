"use client";

// Payment method picker and browser-wallet connection for checkout.
import { CircleCheck, LoaderCircle, Smartphone, Wallet } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/features/language";
import { observePaymentWallets, type PaymentWallet, supportsWalletAccount, supportsWalletPayment } from "@/features/wallet";
import { useDevnetWallet } from "@/features/wallet-session";
import { errorText, shortAddress } from "./format";

export type PayMethod = "wallet" | "qr";
export type WalletChoice = ReturnType<typeof useWalletChoice>;

const fieldClass = "flex min-w-0 flex-col gap-2 text-sm font-medium";
const selectClass = "h-11 min-w-0 border border-input bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/55 disabled:opacity-50";

export function useWalletChoice() {
  const { wallet, accounts, address, selectAddress, connect, disconnect } = useDevnetWallet();
  const [wallets, setWallets] = useState<readonly PaymentWallet[]>();
  useEffect(() => observePaymentWallets(setWallets), []);
  const compatibleWallets = wallets?.filter(supportsWalletPayment);
  const compatibleAccounts = accounts.filter(supportsWalletAccount);
  const account = compatibleAccounts.find((account) => account.address === address) ?? compatibleAccounts[0];
  const activeWallet = wallet && supportsWalletPayment(wallet) && (!wallets || wallets.includes(wallet)) ? wallet : undefined;
  return { wallets, compatibleWallets, compatibleAccounts, account, activeWallet, selectAddress, connect, disconnect };
}

export function WalletChooser({ choice, disabled }: { choice: WalletChoice; disabled: boolean }) {
  const { text } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const { wallets, compatibleWallets, compatibleAccounts, account, activeWallet, selectAddress, connect, disconnect } = choice;

  async function change(candidate?: PaymentWallet) {
    setBusy(true);
    setError(undefined);
    try {
      if (candidate) await connect(candidate);
      else await disconnect();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 border-t border-border pt-4">
      {wallets === undefined ? <p role="status" className="text-sm text-muted-foreground">{text("지갑을 찾고 있어요…", "Looking for wallets…")}</p> : null}
      {compatibleWallets?.length === 0 ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{text("Solana 지갑 확장 프로그램이 없어요. Phantom을 설치하거나 Solana Pay QR로 결제해 주세요.", "No Solana wallet extension was found. Install Phantom or pay with the Solana Pay QR.")} <a className="font-semibold text-primary underline underline-offset-4" href="https://phantom.com/download" target="_blank" rel="noreferrer">Phantom</a></p>
      ) : null}
      {compatibleWallets?.length && !activeWallet ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {compatibleWallets.map((candidate) => (
            <Button key={candidate.name} variant="outline" className="justify-start" disabled={busy || disabled} onClick={() => { void change(candidate); }}>
              {busy ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet aria-hidden="true" />} {text(`${candidate.name} 연결`, `Connect ${candidate.name}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {activeWallet ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <CircleCheck className="size-4 text-primary" aria-hidden="true" /> {activeWallet.name} {account ? <span className="font-normal text-muted-foreground">· {shortAddress(account.address)}</span> : null}
            </span>
            <Button size="sm" variant="ghost" disabled={busy || disabled} onClick={() => { void change(); }}>{text("지갑 바꾸기", "Change wallet")}</Button>
          </div>
          {compatibleAccounts.length > 1 && account ? (
            <label className={fieldClass}>
              {text("결제 계정", "Payment account")}
              <select value={account.address} className={selectClass} disabled={busy || disabled} onChange={(event) => selectAddress(event.target.value)}>
                {compatibleAccounts.map(({ address, label }) => <option key={address} value={address}>{label ? `${label} · ` : ""}{shortAddress(address)}</option>)}
              </select>
            </label>
          ) : null}
          {!account ? <p className="text-sm text-muted-foreground">{text("지갑에 Devnet 계정이 없어요. 지갑을 다시 연결해 주세요.", "Your wallet has no Devnet account. Reconnect your wallet.")}</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{errorText(error, text)}</p> : null}
    </div>
  );
}

export function MethodOption({ selected, onSelect, icon, title, detail, children, disabled }: {
  selected: boolean; onSelect: () => void; icon: ReactNode; title: string; detail: string; children?: ReactNode; disabled?: boolean;
}) {
  return (
    <div className={`grid gap-3 border p-4 transition-colors ${selected ? "border-primary bg-card shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border bg-card hover:border-primary/60"}`}>
      <button type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect} className="flex w-full items-center gap-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/55">
        <span className="grid size-10 shrink-0 place-items-center bg-secondary text-primary">{icon}</span>
        <span className="grid flex-1 gap-0.5"><span className="font-semibold">{title}</span><span className="text-sm text-muted-foreground">{detail}</span></span>
        <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-primary" : "border-border"}`} aria-hidden="true">{selected ? <span className="size-2.5 rounded-full bg-primary" /> : null}</span>
      </button>
      {selected ? children : null}
    </div>
  );
}

export function PaymentMethods({ method, onChange, choice }: { method: PayMethod; onChange: (method: PayMethod) => void; choice: WalletChoice }) {
  const { text } = useLanguage();

  return (
    <div role="radiogroup" aria-labelledby="method-title" className="grid gap-3">
      <MethodOption selected={method === "qr"} onSelect={() => onChange("qr")} icon={<Smartphone className="size-5" aria-hidden="true" />}
        title="Solana Pay QR" detail={text("휴대폰 지갑으로 QR을 찍고 승인 · 가스비 없이 결제", "Scan with your phone wallet and approve · no gas fee")} />
      <MethodOption selected={method === "wallet"} onSelect={() => onChange("wallet")} icon={<Wallet className="size-5" aria-hidden="true" />}
        title={text("PC 지갑 확장", "Desktop wallet extension")} detail={text("휴대폰이 없을 때 · Phantom 등 브라우저 확장으로 같은 Solana Pay 결제", "No phone handy · the same Solana Pay payment from a browser extension")}>
        <WalletChooser choice={choice} disabled={false} />
      </MethodOption>
    </div>
  );
}
