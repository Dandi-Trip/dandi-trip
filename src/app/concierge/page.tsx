import type { Metadata } from "next";
import { Concierge } from "@/features/concierge";

export const metadata: Metadata = { title: "단디 해주세요 | Dandi Trip" };

export default function ConciergePage() {
  return <Concierge />;
}
