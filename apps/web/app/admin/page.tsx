import type { Metadata } from "next";
import Link from "next/link";
import { RoleHome } from "@/modules/auth/role-home";

export const metadata: Metadata = {
  title: "Administration / Administration — SentriQ",
};

export default function AdminPage() {
  return (
    <RoleHome role="admin">
      <Link
        href="/admin/incidents"
        className="block rounded-md border px-4 py-3 text-center font-medium underline underline-offset-4"
      >
        Suivre les incidents
        <span lang="en" className="mt-1 block text-sm font-normal">
          Review incidents
        </span>
      </Link>
    </RoleHome>
  );
}
