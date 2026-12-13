"use client";

// Add-on services shown right before payment. A pickup asks only for the flight, arrival time,
// party size and luggage count; it is saved with the booking, with no real dispatch behind it.
import { Input } from "@/components/ui/input";
import { ADD_ONS, type AddOnId, type PickupDetails } from "@/features/add-ons";
import { useLanguage } from "@/features/language";
import { won } from "./format";

export function AddOnsPicker({ selected, onToggle, pickup, onPickup, maxParty, disabled }: {
  selected: AddOnId[];
  onToggle: (id: AddOnId) => void;
  pickup: PickupDetails;
  onPickup: (pickup: PickupDetails) => void;
  maxParty: number;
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
              {addOn.id === "pickup" && checked ? (
                <div className="grid grid-cols-2 gap-2 border-t border-border pt-3 sm:grid-cols-4">
                  <label className="grid gap-1 text-xs font-semibold text-muted-foreground">{text("항공편 번호", "Flight no.")}
                    <Input value={pickup.flight} disabled={disabled} placeholder="KE1403" autoCapitalize="characters" maxLength={10}
                      onChange={(event) => onPickup({ ...pickup, flight: event.target.value.toUpperCase() })} />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-muted-foreground">{text("도착 시간", "Arrival time")}
                    <Input type="time" value={pickup.arrival} disabled={disabled} onChange={(event) => onPickup({ ...pickup, arrival: event.target.value })} />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-muted-foreground">{text("인원", "Passengers")}
                    <Input type="number" min={1} max={maxParty} value={pickup.party} disabled={disabled}
                      onChange={(event) => onPickup({ ...pickup, party: Number(event.target.value) })} />
                  </label>
                  <label className="grid gap-1 text-xs font-semibold text-muted-foreground">{text("캐리어 수량", "Suitcases")}
                    <Input type="number" min={0} max={20} value={pickup.bags} disabled={disabled}
                      onChange={(event) => onPickup({ ...pickup, bags: Number(event.target.value) })} />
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
