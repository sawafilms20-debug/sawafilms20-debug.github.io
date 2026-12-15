import type { Metadata } from "next";
import AdminRoot from "./AdminRoot";

export const metadata: Metadata = {
  title: "لوحة التحكم — رحيق كنجو",
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return <AdminRoot />;
}
