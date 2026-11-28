"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ShieldAlert,
  LayoutDashboard,
  Building2,
  Users,
  CreditCard,
  Wrench,
  Plug,
  Server,
  Sliders,
  LogOut,
} from "lucide-react";
import { PRODUCT_SHORT_NAME } from "@/lib/config";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";

const ADMIN_NAV = [
  { href: "/admin", label: "Platform Overview", icon: LayoutDashboard },
  { href: "/admin/workspaces", label: "Companies / Workspaces", icon: Building2 },
  { href: "/admin/users", label: "Users & Access", icon: Users },
  { href: "/admin/billing", label: "Plans, Credits & Revenue", icon: CreditCard },
  { href: "/admin/skills", label: "Skills Moderation", icon: Wrench },
  { href: "/admin/integrations", label: "Integrations & Bot Pool", icon: Plug },
  { href: "/admin/infrastructure", label: "Storage & Infra", icon: Server },
  { href: "/admin/system", label: "Flags, Banners & Audit", icon: Sliders },
];

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  // Dedicated login screen renders standalone without admin sidebar
  if (pathname === "/admin/login") {
    return <>{children}</>;
  }

  const handleLogout = async () => {
    await fetch("/api/admin/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/admin/login");
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card">
        <div className="flex h-16 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white font-bold text-xs shadow">
              {PRODUCT_SHORT_NAME}
            </div>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight">Super Admin</span>
              <span className="block text-[10px] text-muted-foreground">Independent Control Plane</span>
            </div>
          </div>
          <Badge variant="red" className="text-[10px]">ROOT</Badge>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors",
                  active
                    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 font-semibold"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-3 space-y-2">
          <div className="rounded-lg bg-muted/50 p-2.5 text-[11px] text-muted-foreground">
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-rose-500" /> Zero-Content Privacy
            </p>
            <p className="mt-0.5 leading-snug">
              Full platform governance (workspaces, users, plans, skills, bots, infra) without leaking tenant code or secrets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign Out of Super Admin
          </button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col lg:pl-64 min-w-0">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border bg-card/90 px-4 sm:px-6 backdrop-blur-md">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <ShieldAlert className="h-4 w-4 text-rose-500" />
            <span>Platform Super Admin Portal</span>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="text-xs font-semibold text-rose-600 hover:underline lg:hidden"
          >
            Sign Out
          </button>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1500px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
