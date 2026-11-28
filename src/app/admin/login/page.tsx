"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert, Lock, ArrowRight } from "lucide-react";
import { Button, Card, CardContent, Input } from "@/components/ui/primitives";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("superadmin@promptmaster.io");
  const [password, setPassword] = useState("SuperAdmin2026!");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const res = await fetch("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "Invalid Super Admin credentials.");
      return;
    }
    router.push("/admin");
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 text-sm font-bold text-white shadow-lg shadow-rose-900/40">
          {PRODUCT_SHORT_NAME}
        </div>
        <div>
          <span className="block text-base font-bold tracking-tight">{PRODUCT_NAME} Super Admin</span>
          <span className="block text-[11px] text-slate-400">Isolated Platform Control Plane</span>
        </div>
      </div>

      <Card className="w-full max-w-md border-slate-800 bg-slate-900 text-slate-100 shadow-2xl">
        <CardContent className="p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold">Super Admin Sign In</h1>
              <p className="text-xs text-slate-400">
                Separate administrative session (`pm_admin_session`). Tenant user accounts cannot access this portal.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300" htmlFor="sa-email">
                Super Admin Email
              </label>
              <Input
                id="sa-email"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError("");
                }}
                className="border-slate-700 bg-slate-950 text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300" htmlFor="sa-pass">
                Password
              </label>
              <Input
                id="sa-pass"
                type="password"
                required
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                className="border-slate-700 bg-slate-950 text-slate-100"
              />
            </div>

            {error && <p className="text-xs font-medium text-rose-400">{error}</p>}

            <Button type="submit" variant="destructive" className="w-full" disabled={loading}>
              <Lock className="h-4 w-4" />
              {loading ? "Verifying Admin Session..." : "Enter Super Admin Control Plane"}
              <ArrowRight className="h-4 w-4" />
            </Button>

            <p className="text-center text-[11px] text-slate-400">
              Seeded Admin: <span className="font-mono text-slate-200">superadmin@promptmaster.io</span> /{" "}
              <span className="font-mono text-slate-200">SuperAdmin2026!</span>
            </p>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
