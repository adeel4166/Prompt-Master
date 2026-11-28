"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button, Card, CardContent, Input } from "@/components/ui/primitives";
import { useWorkspaceStore } from "@/lib/store";
import { PRODUCT_NAME, PRODUCT_SHORT_NAME } from "@/lib/config";

export default function SignUpPage() {
  const router = useRouter();
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [name, setName] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, workspaceName: workspaceName.trim() || undefined, email, password }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; redirectTo?: string; devOtpPreview?: string };
    if (!res.ok) {
      pushToast({ title: "Signup Failed", description: data.error ?? "Please check your details.", variant: "destructive" });
      return;
    }
    pushToast({
      title: "Verification Code Sent",
      description: data.devOtpPreview
        ? `Dev OTP Preview: ${data.devOtpPreview} (configure SMTP/Resend in .env for live email)`
        : "Check your email for the 6-digit verification code.",
      variant: "success",
    });
    router.push(data.redirectTo || "/verify-email");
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
          <div>
            <h1 className="text-xl font-bold">Create your {PRODUCT_NAME} account</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              Free tier includes 5 agents, 5 GB isolated storage, and BYOK support.
            </p>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="su-name">
                Full Name
              </label>
              <Input id="su-name" required placeholder="Alex Morgan" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="su-company">
                Company / Studio Name
              </label>
              <Input
                id="su-company"
                required
                placeholder="e.g. Acme AI Engineering"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="su-email">
                Work Email
              </label>
              <Input id="su-email" type="email" required placeholder="alex@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" htmlFor="su-pass">
                Password
              </label>
              <Input id="su-pass" type="password" required minLength={8} placeholder="At least 8 characters" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <Button type="submit" className="w-full">
              Create Account & Start Onboarding <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
          <p className="text-center text-xs text-muted-foreground">
            Already have a workspace?{" "}
            <Link href="/login" className="font-semibold text-primary hover:underline">
              Log in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
