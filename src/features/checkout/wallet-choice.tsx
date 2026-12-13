"use client";

// Payment method and settlement option cards.
import { Smartphone } from "lucide-react";
import { type ReactNode } from "react";
import { useLanguage } from "@/features/language";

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

// Payment is Solana Pay QR only: one card, nothing to choose or connect.
export function PaymentMethods() {
  const { text } = useLanguage();

  return (
    <div className="flex items-center gap-3 border border-primary bg-card p-4 shadow-[inset_0_0_0_1px_var(--primary)]">
      <span className="grid size-10 shrink-0 place-items-center bg-secondary text-primary"><Smartphone className="size-5" aria-hidden="true" /></span>
      <span className="grid gap-0.5">
        <span className="font-semibold">Solana Pay QR</span>
        <span className="text-sm text-muted-foreground">{text("다음 화면의 QR을 휴대폰 지갑으로 찍고 승인 · 가스비 없이 결제", "Scan the next screen's QR with your phone wallet and approve · no gas fee")}</span>
      </span>
    </div>
  );
}
