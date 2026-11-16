import type { Metadata } from "next";
import { DispatchHome } from "@/modules/dispatch/home";

export const metadata: Metadata = {
  title: "Tableau dispatch / Dispatch dashboard — SentriQ",
};

export default function DispatchPage() {
  return <DispatchHome />;
}
