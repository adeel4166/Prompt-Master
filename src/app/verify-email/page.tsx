"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MailCheck, RefreshCw, ShieldCheck } from "lucide-react";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";
import { Button, Card, Input } from "@/components/ui/primitives";

export default function VerifyEmailPage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setVerifying(true);
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid verification code");
      router.push(data.redirectTo || "/onboarding");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    setError("");
    setInfo("");
    setResending(true);
    try {
      const res = await fetch("/api/auth/resend-otp", { method: "POST", body: JSON.stringify({}) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to resend OTP");
      setInfo(
        data.devOtpPreview
          ? `SMTP not configured locally — dev OTP code: ${data.devOtpPreview}`
          : "A fresh 6-digit code has been sent to your email."
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setResending(false);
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
            <h1 className="text-lg font-bold tracking-tight">Verify your email</h1>
            <p className="text-xs text-muted-foreground">{PRODUCT_NAME} Workspace Security</p>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground flex items-start gap-2.5">
          <MailCheck className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <span>
            We sent a 6-digit verification code to your email address. Enter it below to unlock onboarding and your workspace.
          </span>
        </div>

        <form onSubmit={(e) => void handleVerify(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold">6-Digit Verification Code</label>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="123456"
              className="text-center font-mono text-xl tracking-[0.4em]"
              maxLength={6}
              required
            />
          </div>

          {error && <p className="text-xs font-medium text-destructive">{error}</p>}
          {info && <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{info}</p>}

          <Button type="submit" className="w-full" disabled={verifying || code.length !== 6}>
            <ShieldCheck className="h-4 w-4" />
            {verifying ? "Verifying..." : "Verify & Continue to Onboarding"}
          </Button>
        </form>

        <div className="flex items-center justify-between pt-2 border-t border-border text-xs">
          <button
            type="button"
            onClick={() => void handleResend()}
            disabled={resending}
            className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
          >
            <RefreshCw className={`h-3 w-3 ${resending ? "animate-spin" : ""}`} />
            {resending ? "Sending..." : "Resend OTP Code"}
          </button>
          <Link href="/login" className="text-muted-foreground hover:text-foreground">
            Back to Sign In
          </Link>
        </div>
      </Card>
    </div>
  );
}
