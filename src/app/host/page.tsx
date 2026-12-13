import type { Metadata } from "next";
import { HostSettlement } from "@/features/host-settlement";

export const metadata: Metadata = { title: "호스트 정산 | Dandi Trip" };

export default function HostPage() {
  return <HostSettlement />;
}
