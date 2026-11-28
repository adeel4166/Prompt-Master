"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, XCircle, CreditCard, Landmark, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Switch } from "@/components/ui/primitives";
import { formatCurrency } from "@/lib/utils";
import type { PaymentMethodAccountConfig } from "@/lib/server/schema";

interface PlanRow {
  id: "Free" | "Pro" | "Team";
  monthlyPriceUsd: number;
  storageQuotaGb: number;
  maxAgents: number;
  maxDepartments: number;
  monthlySandboxCap: number;
  builtInVoiceEnabled: boolean;
  builtInVoiceCharLimit: number;
}

interface InvoiceRow {
  id: string;
  workspaceName: string;
  plan: string;
  periodLabel: string;
  amountUsd: number;
  status: string;
}

interface PaymentRequestRow {
  id: string;
  workspaceId: string;
  workspaceName: string;
  ownerEmail: string;
  requestedPlan: "Pro" | "Team";
  billingCycle: "monthly" | "yearly";
  amountUsd: number;
  paymentMethod: string;
  senderAccount: string;
  transactionReference: string;
  proofNote: string | null;
  status: "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  createdAt: string;
}

export default function AdminBillingPage() {
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodAccountConfig[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequestRow[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingMethods, setSavingMethods] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectReasonById, setRejectReasonById] = useState<Record<string, string>>({});

  const load = async () => {
    const res = await fetch("/api/admin/billing");
    if (res.ok) {
      const data = (await res.json()) as {
        plans: PlanRow[];
        invoices: InvoiceRow[];
        paymentMethodsConfig?: PaymentMethodAccountConfig[];
        paymentRequests?: PaymentRequestRow[];
      };
      setPlans(data.plans);
      setInvoices(data.invoices);
      setPaymentMethods(data.paymentMethodsConfig ?? []);
      setPaymentRequests(data.paymentRequests ?? []);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updatePlanField = (id: PlanRow["id"], field: keyof PlanRow, val: number | boolean) => {
    setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, [field]: val } : p)));
  };

  const savePlan = async (plan: PlanRow) => {
    setSavingId(plan.id);
    await fetch("/api/admin/billing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(plan),
    });
    setSavingId(null);
    void load();
  };

  const updateMethodField = (
    id: PaymentMethodAccountConfig["id"],
    field: keyof PaymentMethodAccountConfig,
    value: string | boolean
  ) => {
    setPaymentMethods((prev) => prev.map((m) => (m.id === id ? { ...m, [field]: value } : m)));
  };

  const savePaymentMethods = async () => {
    setSavingMethods(true);
    await fetch("/api/admin/billing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_payment_methods", paymentMethodsConfig: paymentMethods }),
    });
    setSavingMethods(false);
    void load();
  };

  const reviewPayment = async (id: string, action: "approve_payment" | "reject_payment") => {
    setReviewingId(id);
    await fetch("/api/admin/billing", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        paymentRequestId: id,
        rejectionReason: rejectReasonById[id] || undefined,
      }),
    });
    setReviewingId(null);
    void load();
  };

  const pendingCount = paymentRequests.filter((r) => r.status === "pending").length;

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Subscriptions, Payment Verification &amp; Revenue</h1>
        <p className="text-xs text-muted-foreground">
          Configure Free / Pro / Team quotas, manage receiving payment accounts (Bank/JazzCash/EasyPaisa/Wise/USDT), and approve manual upgrade proofs.
        </p>
      </div>

      {/* PENDING PAYMENT REQUESTS QUEUE */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" /> Manual Payment Verification Queue
          </CardTitle>
          <Badge variant={pendingCount > 0 ? "yellow" : "green"}>{pendingCount} Pending</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {paymentRequests.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">No manual payment requests submitted yet.</p>
          ) : (
            paymentRequests.map((req) => (
              <div key={req.id} className="rounded-xl border border-border p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm">{req.workspaceName}</span>
                      <Badge variant="blue">{req.requestedPlan} ({req.billingCycle})</Badge>
                      <Badge variant={req.status === "approved" ? "green" : req.status === "rejected" ? "red" : "yellow"}>
                        {req.status}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground mt-0.5">
                      Owner: <span className="text-foreground">{req.ownerEmail}</span> · Method:{" "}
                      <strong className="uppercase">{req.paymentMethod.replace("_", " ")}</strong> · Amount:{" "}
                      <strong className="text-foreground">{formatCurrency(req.amountUsd)}</strong>
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {new Date(req.createdAt).toLocaleString()}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 rounded-lg bg-muted/40 p-2.5 font-mono text-[11px]">
                  <div>
                    <span className="text-muted-foreground block font-sans text-[10px]">Sender Account</span>
                    {req.senderAccount}
                  </div>
                  <div>
                    <span className="text-muted-foreground block font-sans text-[10px]">Transaction ID / Ref</span>
                    <strong className="text-primary">{req.transactionReference}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block font-sans text-[10px]">Note</span>
                    <span className="font-sans">{req.proofNote || "—"}</span>
                  </div>
                </div>

                {req.status === "pending" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <Input
                      value={rejectReasonById[req.id] || ""}
                      onChange={(e) => setRejectReasonById((prev) => ({ ...prev, [req.id]: e.target.value }))}
                      placeholder="Optional rejection reason (e.g. TID not found in bank statement)"
                      className="h-8 text-xs flex-1 min-w-[220px]"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="success"
                        disabled={reviewingId === req.id}
                        onClick={() => void reviewPayment(req.id, "approve_payment")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Upgrade
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={reviewingId === req.id}
                        onClick={() => void reviewPayment(req.id, "reject_payment")}
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  </div>
                )}

                {req.status === "rejected" && req.rejectionReason && (
                  <p className="text-destructive text-[11px]">Rejection Reason: {req.rejectionReason}</p>
                )}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* RECEIVING PAYMENT ACCOUNTS EDITOR */}
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-sm flex items-center gap-2">
            <Landmark className="h-4 w-4 text-primary" /> Receiving Payment Accounts (Shown to Users on Upgrade)
          </CardTitle>
          <Button size="sm" disabled={savingMethods} onClick={() => void savePaymentMethods()}>
            <CreditCard className="h-3.5 w-3.5" />
            {savingMethods ? "Saving..." : "Save Receiving Accounts"}
          </Button>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {paymentMethods.map((m) => (
            <div key={m.id} className="rounded-xl border border-border p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm">{m.label}</span>
                <Switch
                  ariaLabel={`Enable ${m.label}`}
                  checked={m.enabled}
                  onCheckedChange={(v) => updateMethodField(m.id, "enabled", v)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-muted-foreground">Account Title</label>
                  <Input
                    value={m.accountTitle}
                    onChange={(e) => updateMethodField(m.id, "accountTitle", e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground">Bank / Network</label>
                  <Input
                    value={m.bankOrNetwork}
                    onChange={(e) => updateMethodField(m.id, "bankOrNetwork", e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground">Account Number / IBAN / Wallet</label>
                <Input
                  value={m.accountNumber}
                  onChange={(e) => updateMethodField(m.id, "accountNumber", e.target.value)}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground">User Instructions</label>
                <Input
                  value={m.instructions}
                  onChange={(e) => updateMethodField(m.id, "instructions", e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* PLAN TIERS */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {plans.map((p) => (
          <Card key={p.id}>
            <CardHeader className="pb-3 flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">{p.id} Plan</CardTitle>
              <Badge variant="outline">{formatCurrency(p.monthlyPriceUsd)}/mo</Badge>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-muted-foreground">Price (USD/mo)</label>
                  <Input type="number" value={p.monthlyPriceUsd} onChange={(e) => updatePlanField(p.id, "monthlyPriceUsd", Number(e.target.value))} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-muted-foreground">Storage (GB)</label>
                  <Input type="number" value={p.storageQuotaGb} onChange={(e) => updatePlanField(p.id, "storageQuotaGb", Number(e.target.value))} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-muted-foreground">Max Agents</label>
                  <Input type="number" value={p.maxAgents} onChange={(e) => updatePlanField(p.id, "maxAgents", Number(e.target.value))} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="text-[11px] text-muted-foreground">Max Depts</label>
                  <Input type="number" value={p.maxDepartments} onChange={(e) => updatePlanField(p.id, "maxDepartments", Number(e.target.value))} className="h-8 text-xs" />
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Built-in Platform Voice</span>
                  <Switch
                    ariaLabel={`Enable built-in voice for ${p.id}`}
                    checked={p.builtInVoiceEnabled}
                    onCheckedChange={(v) => updatePlanField(p.id, "builtInVoiceEnabled", v)}
                  />
                </div>
                <div>
                  <label className="text-[11px] text-muted-foreground">Monthly Voice Char Limit</label>
                  <Input
                    type="number"
                    step={5000}
                    value={p.builtInVoiceCharLimit}
                    onChange={(e) => updatePlanField(p.id, "builtInVoiceCharLimit", Number(e.target.value))}
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>
              <Button size="sm" className="w-full" disabled={savingId === p.id} onClick={() => void savePlan(p)}>
                {savingId === p.id ? "Saving..." : `Save ${p.id} Defaults`}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* INVOICES LEDGER */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Platform-Wide Invoices Ledger</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5">Invoice ID</th>
                <th className="px-4 py-2.5">Company</th>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5">Amount</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <td className="px-4 py-2.5 font-mono">{inv.id}</td>
                  <td className="px-4 py-2.5 font-medium">{inv.workspaceName}</td>
                  <td className="px-4 py-2.5">{inv.periodLabel}</td>
                  <td className="px-4 py-2.5 font-semibold">{formatCurrency(inv.amountUsd)}</td>
                  <td className="px-4 py-2.5">
                    <Badge variant={inv.status === "paid" ? "green" : "yellow"}>{inv.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
