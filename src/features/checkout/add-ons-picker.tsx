"use client";

// Add-on services shown right before payment. Airport transfers collect only the requested time.
import { Input } from "@/components/ui/input";
import { ADD_ONS, type AddOnId, type AirportTransferTimes } from "@/features/add-ons";
import { useLanguage } from "@/features/language";
import { won } from "./format";

export function AddOnsPicker({ selected, onToggle, airportTimes, onAirportTimes, disabled }: {
  selected: AddOnId[];
  onToggle: (id: AddOnId) => void;
  airportTimes: AirportTransferTimes;
  onAirportTimes: (times: AirportTransferTimes) => void;
  disabled: boolean;
}) {
  const { text } = useLanguage();

  return (
    <section className="grid gap-3" aria-labelledby="add-ons-title">
      <div className="grid gap-1">
        <h2 id="add-ons-title" className="text-xl font-bold">{text("부가서비스 추가", "Add services")}</h2>
        <p className="text-sm text-muted-foreground">{text("여행에 필요한 서비스를 숙소와 한 번에 결제해요.", "Pay for travel services together with your stay.")}</p>
      </div>
      <div className="grid gap-2">
        {ADD_ONS.map((addOn) => {
          const checked = selected.includes(addOn.id);
          return (
            <div key={addOn.id} className={`grid gap-3 border p-3 transition-colors ${checked ? "border-primary bg-card shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border bg-card"}`}>
              <label className="flex cursor-pointer items-center gap-3">
                <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={checked} disabled={disabled} onChange={() => onToggle(addOn.id)} />
                <span className="text-xl" aria-hidden="true">{addOn.icon}</span>
                <span className="flex-1 font-semibold">{text(addOn.ko, addOn.en)}</span>
                <span className="font-semibold tabular-nums">{won(addOn.krw)}</span>
              </label>
              {checked && (addOn.id === "pickup" || addOn.id === "sending") ? (
                <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                  <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
                    {addOn.id === "pickup" ? text("공항 픽업 시간", "Airport pickup time") : text("공항 샌딩 도착 시간", "Airport drop-off time")}
                    <Input type="time" required value={addOn.id === "pickup" ? airportTimes.pickupTime ?? "" : airportTimes.sendingTime ?? ""} disabled={disabled}
                      onChange={(event) => onAirportTimes(addOn.id === "pickup"
                        ? { ...airportTimes, pickupTime: event.target.value }
                        : { ...airportTimes, sendingTime: event.target.value })} />
                  </label>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
