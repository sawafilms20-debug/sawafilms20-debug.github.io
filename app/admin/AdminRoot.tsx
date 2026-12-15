"use client";

import dynamic from "next/dynamic";
/* Imported here, statically, as well as by the screens that use them: CSS
   imported only inside a component loaded with ssr:false never reaches the
   page in development, and the order (shell, home, analytics) is the cascade
   order the files are written for. */
import "./styles/shell.css";
import "./styles/home.css";
import "./styles/analytics.css";
import "./styles/google.css";

/* The dashboard is drawn in the browser only. It is private and never
   indexed, every screen needs the signed-in session first anyway, and
   rendering it client-side lets the saved language (Arabic or English) apply
   from the very first frame. */
const AdminApp = dynamic(() => import("./AdminApp"), {
  ssr: false,
  loading: () => <div className="adm-shell" aria-busy="true" />,
});

export default function AdminRoot() {
  return <AdminApp />;
}
