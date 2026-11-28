"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KeyRound, Mail, CheckCircle2 } from "lucide-react";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";
import { Button, Card, Input } from "@/components/ui/primitives";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const [step, setStep] = useState<"request" | "reset">("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send reset code");
      setInfo(
        data.devOtpPreview
          ? `SMTP not configured locally — dev reset code: ${data.devOtpPreview}`
          : data.message || "Reset code sent to your email."
      );
      setStep("reset");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim(), newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Password reset failed");
      router.push("/login");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground font-bold">
            {PRODUCT_SHORT_NAME}
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight">Reset Password</h1>
            <p className="text-xs text-muted-foreground">{PRODUCT_NAME} Account Recovery</p>
          </div>
        </div>

        {step === "request" ? (
          <form onSubmit={(e) => void handleRequestCode(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">Workspace Email</label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
              />
            </div>
            {error && <p className="text-xs font-medium text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              <Mail className="h-4 w-4" />
              {loading ? "Sending code..." : "Send 6-Digit Reset Code"}
            </Button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-4">
            {info && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                {info}
              </div>
            )}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">6-Digit Reset Code</label>
              <Input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                className="font-mono text-center tracking-[0.35em]"
                maxLength={6}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">New Password (min 8 chars)</label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>
            {error && <p className="text-xs font-medium text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={loading}>
              <KeyRound className="h-4 w-4" />
              {loading ? "Updating..." : "Set New Password"}
            </Button>
          </form>
        )}

        <div className="text-center pt-2 border-t border-border text-xs">
          <Link href="/login" className="text-primary hover:underline font-medium inline-flex items-center gap-1">
            <CheckCircle2 className="h-3.5 w-3.5" /> Return to Sign In
          </Link>
        </div>
      </Card>
    </div>
  );
}
