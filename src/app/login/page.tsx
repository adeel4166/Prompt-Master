"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, ArrowRight, ShieldCheck } from "lucide-react";
import { Button, Card, CardContent, Input } from "@/components/ui/primitives";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";

export default function LoginPage() {
  const router = useRouter();
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [step, setStep] = useState<"credentials" | "2fa">("credentials");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("step") === "2fa") setStep("2fa");
  }, []);

  const handleCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      requires2FA?: boolean;
      onboardingCompleted?: boolean;
      error?: string;
    };
    if (!res.ok) {
      setError(data.error ?? "Invalid credentials.");
      return;
    }
    if (data.requires2FA) {
      setStep("2fa");
    } else {
      pushToast({ title: "Welcome back!", description: "Session verified.", variant: "success" });
      router.push(data.onboardingCompleted === false ? "/onboarding" : "/app/office");
    }
  };

  const handle2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!/^\d{6}$/.test(code.trim())) {
      setError("Enter a valid 6-digit authenticator code.");
      return;
    }
    const res = await fetch("/api/auth/2fa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code.trim() }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) {
      setError(data.error ?? "Invalid 2FA code.");
      return;
    }
    pushToast({ title: "Welcome back!", description: "2FA session verified.", variant: "success" });
    router.push("/app/office");
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <Link href="/" className="mb-6 flex items-center gap-2.5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow">
          {PRODUCT_SHORT_NAME}
        </div>
        <span className="text-base font-bold tracking-tight">{PRODUCT_NAME}</span>
      </Link>

      <Card className="w-full max-w-md shadow-xl">
        <CardContent className="p-6 space-y-5">
          {step === "credentials" ? (
            <>
              <div>
                <h1 className="text-xl font-bold">Sign in to your AI Office</h1>
                <p className="mt-1 text-xs text-muted-foreground">
                  Protected with mandatory 2FA for Owner and Approver accounts.
                </p>
              </div>
              <form onSubmit={handleCredentials} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="login-email">
                    Work Email
                  </label>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium" htmlFor="login-pass">
                      Password
                    </label>
                    <Link href="/forgot-password" className="text-[11px] font-medium text-primary hover:underline">
                      Forgot password?
                    </Link>
                  </div>
                  <Input
                    id="login-pass"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                  />
                </div>
                {error && <p className="text-xs font-medium text-rose-600">{error}</p>}
                <Button type="submit" className="w-full">
                  Sign In <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
              <p className="text-center text-xs text-muted-foreground">
                New to {PRODUCT_NAME}?{" "}
                <Link href="/signup" className="font-semibold text-primary hover:underline">
                  Create an account
                </Link>
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h1 className="text-lg font-bold">Two-Factor Verification</h1>
                  <p className="text-xs text-muted-foreground">Enter the 6-digit code from your authenticator app.</p>
                </div>
              </div>
              <form onSubmit={handle2FA} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium" htmlFor="login-2fa">
                    Authenticator Code
                  </label>
                  <Input
                    id="login-2fa"
                    autoFocus
                    maxLength={6}
                    inputMode="numeric"
                    placeholder="123456"
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.replace(/\D/g, ""));
                      setError("");
                    }}
                    className="text-center font-mono text-lg tracking-[0.4em]"
                  />
                  {error && <p className="text-xs text-rose-600">{error}</p>}
                </div>
                <Button type="submit" className="w-full">
                  <Lock className="h-4 w-4" /> Verify & Enter Office
                </Button>
                <Button type="button" variant="ghost" className="w-full" size="sm" onClick={() => setStep("credentials")}>
                  Back to credentials
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
