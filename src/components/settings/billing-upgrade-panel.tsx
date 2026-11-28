"use client";

import React, { useEffect, useState } from "react";
import { CreditCard, CheckCircle2, Clock, Sparkles, Copy, AlertCircle } from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Progress, Textarea } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/utils";
import type { PaymentMethodAccountConfig } from "@/lib/server/schema";

interface BillingApiResponse {
  plan: "Free" | "Pro" | "Team";
  subscriptionStatus: string;
  billingCycle: "monthly" | "yearly";
  planExpiresAt: string | null;
  usage: {
    agentsUsed: number;
    maxAgents: number;
    departmentsUsed: number;
    maxDepartments: number;
    storageUsedGb: number;
    storageQuotaGb: number;
    voiceCharsUsed: number;
    voiceCharLimit: number;
    builtInVoiceEnabled: boolean;
    apiSpendUsd: number;
  };
  plans: {
    id: "Free" | "Pro" | "Team";
    monthlyPriceUsd: number;
    storageQuotaGb: number;
    maxAgents: number;
    maxDepartments: number;
    builtInVoiceEnabled: boolean;
    builtInVoiceCharLimit: number;
  }[];
  paymentMethods: PaymentMethodAccountConfig[];
  paymentRequests: {
    id: string;
    requestedPlan: string;
    billingCycle: string;
    amountUsd: number;
    paymentMethod: string;
    senderAccount: string;
    transactionReference: string;
    status: "pending" | "approved" | "rejected";
    rejectionReason: string | null;
    createdAt: string;
  }[];
  invoices: {
    id: string;
    date: string;
    amountUsd: number;
    status: string;
    plan: string;
  }[];
}

export function BillingUpgradePanel() {
  const pushToast = useWorkspaceStore((s) => s.pushToast);
  const [data, setData] = useState<BillingApiResponse | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [selectedPlan, setSelectedPlan] = useState<"Pro" | "Team">("Pro");
  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly">("monthly");
  const [methodId, setMethodId] = useState<PaymentMethodAccountConfig["id"]>("bank_transfer");
  const [senderAccount, setSenderAccount] = useState("");
  const [transactionReference, setTransactionReference] = useState("");
  const [proofNote, setProofNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadBilling = async () => {
    const res = await fetch("/api/billing");
    if (res.ok) {
      const json = (await res.json()) as BillingApiResponse;
      setData(json);
      if (json.paymentMethods.length > 0) {
        setMethodId(json.paymentMethods[0].id);
      }
    }
  };

  useEffect(() => {
    void loadBilling();
  }, []);

  if (!data) {
    return <Card className="p-6 text-xs text-muted-foreground">Loading live billing &amp; quota telemetry...</Card>;
  }

  const targetPlanCfg = data.plans.find((p) => p.id === selectedPlan);
  // Prices come only from the server plan config; null means "not configured" (rendered as —).
  const baseMonthly = targetPlanCfg?.monthlyPriceUsd ?? null;
  const payableAmount =
    baseMonthly === null ? null : billingCycle === "yearly" ? Number((baseMonthly * 12 * 0.8).toFixed(2)) : baseMonthly;
  const activeMethod = data.paymentMethods.find((m) => m.id === methodId) ?? data.paymentMethods[0];
  const pendingReq = data.paymentRequests.find((r) => r.status === "pending");

  const daysLeft = data.planExpiresAt
    ? Math.max(0, Math.ceil((new Date(data.planExpiresAt).getTime() - Date.now()) / 86_400_000))
    : null;

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/billing/upgrade-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedPlan: selectedPlan,
          billingCycle,
          paymentMethod: methodId,
          senderAccount,
          transactionReference,
          proofNote,
        }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || "Failed to submit payment proof");
      pushToast({
        title: "Upgrade Payment Submitted",
        description: "Super Admin will verify your Transaction ID and activate your plan shortly.",
        variant: "success",
      });
      setModalOpen(false);
      setSenderAccount("");
      setTransactionReference("");
      setProofNote("");
      await loadBilling();
    } catch (err) {
      pushToast({ title: "Submission Error", description: (err as Error).message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Current Plan & Expiry Banner */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="text-base">{data.plan} Plan</CardTitle>
              <Badge variant="green" className="capitalize">{data.subscriptionStatus}</Badge>
              {pendingReq && <Badge variant="yellow">Upgrade Pending Verification</Badge>}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {daysLeft !== null
                ? `Active (${data.billingCycle}) — expires in ${daysLeft} day(s) (${new Date(data.planExpiresAt!).toLocaleDateString()})`
                : `Active ${data.plan} workspace tier with live MySQL quota enforcement.`}
            </p>
          </div>
          <Button size="sm" onClick={() => setModalOpen(true)}>
            <Sparkles className="h-3.5 w-3.5" /> Upgrade Plan
          </Button>
        </CardHeader>

        {/* Real Quota Usage Meters */}
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div className="rounded-xl border border-border p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">AI Agents</span>
              <span className="font-bold">{data.usage.agentsUsed} / {data.usage.maxAgents}</span>
            </div>
            <Progress value={(data.usage.agentsUsed / Math.max(1, data.usage.maxAgents)) * 100} className="h-1.5" />
          </div>
          <div className="rounded-xl border border-border p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Departments</span>
              <span className="font-bold">{data.usage.departmentsUsed} / {data.usage.maxDepartments}</span>
            </div>
            <Progress value={(data.usage.departmentsUsed / Math.max(1, data.usage.maxDepartments)) * 100} className="h-1.5" />
          </div>
          <div className="rounded-xl border border-border p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Sandbox Storage</span>
              <span className="font-bold">{data.usage.storageUsedGb.toFixed(1)} / {data.usage.storageQuotaGb} GB</span>
            </div>
            <Progress value={(data.usage.storageUsedGb / Math.max(1, data.usage.storageQuotaGb)) * 100} className="h-1.5" />
          </div>
          <div className="rounded-xl border border-border p-3 space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Jarvis Voice</span>
              <span className="font-bold">
                {data.usage.builtInVoiceEnabled
                  ? `${data.usage.voiceCharsUsed.toLocaleString()} / ${data.usage.voiceCharLimit.toLocaleString()}`
                  : "BYOK Only"}
              </span>
            </div>
            <Progress
              value={
                data.usage.voiceCharLimit > 0
                  ? (data.usage.voiceCharsUsed / data.usage.voiceCharLimit) * 100
                  : 0
              }
              className="h-1.5"
            />
          </div>
        </CardContent>
      </Card>

      {/* Manual Payment Request History */}
      {data.paymentRequests.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" /> Upgrade Payment Requests
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {data.paymentRequests.map((req) => (
              <div key={req.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
                <div>
                  <p className="font-semibold">
                    {req.requestedPlan} ({req.billingCycle}) — {formatCurrency(req.amountUsd)} via{" "}
                    <span className="uppercase">{req.paymentMethod.replace("_", " ")}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground font-mono">
                    Ref: {req.transactionReference} · Sender: {req.senderAccount}
                  </p>
                  {req.status === "rejected" && req.rejectionReason && (
                    <p className="text-[11px] text-destructive flex items-center gap-1 mt-1">
                      <AlertCircle className="h-3 w-3" /> {req.rejectionReason}
                    </p>
                  )}
                </div>
                <Badge variant={req.status === "approved" ? "green" : req.status === "rejected" ? "red" : "yellow"}>
                  {req.status}
                </Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Invoice History */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" /> Invoices &amp; Receipts
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">Invoice</th>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5">Amount</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-2.5 font-mono">{inv.id}</td>
                  <td className="px-4 py-2.5">{inv.date}</td>
                  <td className="px-4 py-2.5 font-semibold">{formatCurrency(inv.amountUsd)}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant={inv.status === "Paid" ? "green" : "yellow"}>{inv.status}</Badge>
                  </td>
                </tr>
              ))}
              {data.invoices.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                    No invoices generated yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* UPGRADE PLAN MODAL */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Upgrade Workspace Plan"
        description="Choose your plan and billing cycle, transfer to our official receiving account, and submit your Transaction ID for instant Super Admin verification."
      >
        <form onSubmit={(e) => void handleSubmitProof(e)} className="space-y-4 text-xs">
          {/* Monthly vs Yearly Toggle */}
          <div className="flex items-center justify-center gap-2 rounded-xl bg-muted/50 p-1">
            <button
              type="button"
              onClick={() => setBillingCycle("monthly")}
              className={`flex-1 rounded-lg py-2 font-semibold transition-colors ${
                billingCycle === "monthly" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("yearly")}
              className={`flex-1 rounded-lg py-2 font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                billingCycle === "yearly" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground"
              }`}
            >
              Yearly <Badge variant="green" className="text-[9px]">Save 20%</Badge>
            </button>
          </div>

          {/* Plan Selector */}
          <div className="grid grid-cols-2 gap-3">
            {(["Pro", "Team"] as const).map((tier) => {
              const cfg = data.plans.find((p) => p.id === tier);
              const price = cfg?.monthlyPriceUsd ?? null;
              const display = price === null ? null : billingCycle === "yearly" ? Math.round(price * 12 * 0.8) : price;
              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setSelectedPlan(tier)}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    selectedPlan === tier
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "border-border hover:border-primary/40"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-sm">{tier}</span>
                    <span className="font-bold text-primary">
                      {formatCurrency(display)}/{billingCycle === "yearly" ? "yr" : "mo"}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {cfg
                      ? `${cfg.maxAgents} agents · ${cfg.maxDepartments} depts · ${cfg.storageQuotaGb} GB`
                      : "Plan limits not configured"}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-2">
            <label className="font-semibold">Select Payment Method</label>
            <div className="flex flex-wrap gap-1.5">
              {data.paymentMethods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMethodId(m.id)}
                  className={`rounded-lg border px-3 py-1.5 font-medium transition-colors ${
                    methodId === m.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Receiving Account Details Box */}
          {activeMethod && (
            <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-primary">{activeMethod.bankOrNetwork}</span>
                <span className="font-bold">Total Due: {formatCurrency(payableAmount)} USD</span>
              </div>
              <p>
                Account Title: <strong>{activeMethod.accountTitle}</strong>
              </p>
              <div className="flex items-center justify-between rounded bg-background px-2.5 py-1.5 font-mono text-xs border border-border">
                <span>{activeMethod.accountNumber}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(activeMethod.accountNumber);
                    pushToast({ title: "Copied account number", variant: "success" });
                  }}
                  className="text-primary hover:underline inline-flex items-center gap-1 font-sans text-[10px]"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">{activeMethod.instructions}</p>
            </div>
          )}

          {/* Proof Inputs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-semibold">Sender Account / Mobile Number</label>
              <Input
                value={senderAccount}
                onChange={(e) => setSenderAccount(e.target.value)}
                placeholder="e.g. 0300-9876543 or Bank Name"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold">Transaction ID / Reference (TID)</label>
              <Input
                value={transactionReference}
                onChange={(e) => setTransactionReference(e.target.value)}
                placeholder="e.g. TID-98412049"
                className="font-mono"
                required
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-semibold">Additional Note (Optional)</label>
            <Textarea
              value={proofNote}
              onChange={(e) => setProofNote(e.target.value)}
              placeholder="Any transfer notes or receipt URL..."
              rows={2}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || payableAmount === null}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              {submitting ? "Submitting..." : `Submit ${formatCurrency(payableAmount)} Proof`}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
