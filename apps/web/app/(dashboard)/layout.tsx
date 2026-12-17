import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-sidebar";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a
        href="#main"
        className="sr-only z-50 rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <AppShell>
        <main id="main" className="page">
          {children}
        </main>
        <footer className="page-foot">
          Framework references show which requirements a policy supports, not that a law requires
          it. Your auditor makes the final call.{" "}
          <Link href="/about" className="underline underline-offset-4">
            About Runa
          </Link>
        </footer>
      </AppShell>
    </>
  );
}
