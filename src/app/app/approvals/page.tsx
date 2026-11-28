"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  MessageSquare,
  Pencil,
  Clock,
  Lock,
  Layers,
  CheckSquare,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Textarea,
} from "@/components/ui/primitives";
import { AgentAvatar, RiskBadge } from "@/components/ui/status-ui";
import { Dialog } from "@/components/ui/dialog";
import { formatCountdown, formatRelativeTime } from "@/lib/utils";
import type { ApprovalItem, ApprovalRisk } from "@/lib/types";

export default function ApprovalsPage() {
  const approvals = useWorkspaceStore((s) => s.approvals);
  const agents = useWorkspaceStore((s) => s.agents);
  const departments = useWorkspaceStore((s) => s.departments);
  const approveItem = useWorkspaceStore((s) => s.approveItem);
  const batchApproveItems = useWorkspaceStore((s) => s.batchApproveItems);
  const rejectItem = useWorkspaceStore((s) => s.rejectItem);
  const askApprovalQuestion = useWorkspaceStore((s) => s.askApprovalQuestion);

  const [statusTab, setStatusTab] = useState<"pending" | "resolved" | "all">("pending");
  const [riskFilter, setRiskFilter] = useState<ApprovalRisk | "all">("all");
  const [selectedBundleIds, setSelectedBundleIds] = useState<string[]>([]);

  // Modals
  const [twoFaTarget, setTwoFaTarget] = useState<{ item: ApprovalItem; editedNotes?: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [twoFaError, setTwoFaError] = useState("");

  const [rejectTarget, setRejectTarget] = useState<ApprovalItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const [questionTarget, setQuestionTarget] = useState<ApprovalItem | null>(null);
  const [questionText, setQuestionText] = useState("");

  const [editTarget, setEditTarget] = useState<ApprovalItem | null>(null);
  const [editNotes, setEditNotes] = useState("");

  const pendingBundled = useMemo(
    () => approvals.filter((a) => a.status === "pending" && a.bundleGroup),
    [approvals]
  );

  const filtered = useMemo(() => {
    return approvals.filter((a) => {
      if (statusTab === "pending" && a.status !== "pending") return false;
      if (statusTab === "resolved" && a.status === "pending") return false;
      if (riskFilter !== "all" && a.risk !== riskFilter) return false;
      return true;
    });
  }, [approvals, statusTab, riskFilter]);

  const handleApproveClick = (item: ApprovalItem, editedNotes?: string) => {
    if (item.risk === "red") {
      setTwoFaCode("");
      setTwoFaError("");
      setTwoFaTarget({ item, editedNotes });
    } else {
      void approveItem(item.id, editedNotes);
    }
  };

  const confirmTwoFa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFaTarget) return;
    const code = twoFaCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setTwoFaError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    const res = await approveItem(twoFaTarget.item.id, twoFaTarget.editedNotes, code);
    if (!res.ok) {
      setTwoFaError(res.error || "Invalid 6-digit TOTP code.");
      return;
    }
    setTwoFaTarget(null);
  };

  const toggleBundleSelection = (id: string) => {
    setSelectedBundleIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">Approvals Inbox</h1>
            <Badge variant={pendingCount > 0 ? "red" : "green"}>{pendingCount} pending</Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Every risky agent action includes evidence, risk analysis, cost estimate, and a 72-hour expiry timer. Red actions require 2FA.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-card p-1">
            {(["pending", "resolved", "all"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setStatusTab(t)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                  statusTab === t ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-xl border border-border bg-card p-1">
            {(["all", "red", "yellow", "green"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRiskFilter(r)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize ${
                  riskFilter === r ? "bg-secondary text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bundled Approvals Panel */}
      {pendingBundled.length > 0 && statusTab !== "resolved" && (
        <Card className="border-emerald-500/30 bg-emerald-500/[0.04]">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0 pb-3">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <CardTitle>Bundled Approvals ({pendingBundled.length})</CardTitle>
            </div>
            <Button
              size="sm"
              variant="success"
              disabled={selectedBundleIds.filter((id) => pendingBundled.some((b) => b.id === id)).length === 0}
              onClick={() => {
                const valid = selectedBundleIds.filter((id) => pendingBundled.some((b) => b.id === id));
                void batchApproveItems(valid).then(() => setSelectedBundleIds([]));
              }}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Approve Selected ({selectedBundleIds.filter((id) => pendingBundled.some((b) => b.id === id)).length})
            </Button>
          </CardHeader>
          <CardContent className="space-y-2">
            {pendingBundled.map((item) => {
              const checked = selectedBundleIds.includes(item.id);
              return (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs hover:border-emerald-500/40"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleBundleSelection(item.id)}
                      className="h-4 w-4 rounded border-input accent-emerald-600"
                    />
                    <span className="font-mono text-[11px] text-muted-foreground">{item.id}</span>
                    <span className="truncate font-semibold">{item.title}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <RiskBadge risk={item.risk} />
                    <span className="text-[11px] text-muted-foreground">{formatCountdown(item.expiresAt)}</span>
                  </div>
                </label>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Approval Cards */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-5 w-5" />}
          title="No approvals in this view"
          description="All queued items matching your filters have been processed."
          action={
            statusTab === "pending" ? (
              <Button variant="outline" size="sm" onClick={() => setStatusTab("all")}>
                View Approval History
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const agent = agents.find((a) => a.id === item.agentId);
            const dept = departments.find((d) => d.id === item.departmentId);
            const borderTone =
              item.risk === "red"
                ? "border-l-4 border-l-rose-500"
                : item.risk === "yellow"
                ? "border-l-4 border-l-amber-500"
                : "border-l-4 border-l-emerald-500";

            return (
              <Card key={item.id} className={`overflow-hidden ${borderTone}`}>
                <CardContent className="p-5 space-y-4">
                  {/* Top Row */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {agent && (
                        <Link href={`/app/agents/${agent.id}`}>
                          <AgentAvatar initials={agent.avatarInitials} color={agent.avatarColor} status={agent.status} />
                        </Link>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted-foreground">{item.id}</span>
                          <RiskBadge risk={item.risk} />
                          {item.status !== "pending" && (
                            <Badge
                              variant={
                                item.status === "approved" ? "green" : item.status === "rejected" ? "red" : "yellow"
                              }
                            >
                              {item.status.toUpperCase()}
                            </Badge>
                          )}
                          {item.bundleGroup && <Badge variant="outline">{item.bundleGroup}</Badge>}
                        </div>
                        <h3 className="mt-1 text-base font-bold">{item.title}</h3>
                        <p className="text-xs text-muted-foreground">
                          Requested by <span className="font-medium text-foreground">{agent?.name ?? item.agentId}</span>
                          {dept ? ` (${dept.name})` : ""} ·{" "}
                          {formatRelativeTime(item.createdAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 rounded-lg bg-muted px-2.5 py-1 font-medium text-muted-foreground">
                        <Clock className="h-3.5 w-3.5" />
                        {formatCountdown(item.expiresAt)}
                      </span>
                      <span className="rounded-lg border border-border px-2.5 py-1 font-semibold">
                        Est. Cost: {item.costEstimate}
                      </span>
                    </div>
                  </div>

                  {/* Structured Decision Grid: What / Why / Benefit / Risk */}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4 text-xs">
                    <div className="rounded-xl bg-muted/40 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">What</p>
                      <p className="mt-1 leading-relaxed">{item.what}</p>
                    </div>
                    <div className="rounded-xl bg-muted/40 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Why</p>
                      <p className="mt-1 leading-relaxed">{item.why}</p>
                    </div>
                    <div className="rounded-xl bg-emerald-500/[0.06] border border-emerald-500/20 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                        Benefit
                      </p>
                      <p className="mt-1 leading-relaxed">{item.benefit}</p>
                    </div>
                    <div className="rounded-xl bg-rose-500/[0.06] border border-rose-500/20 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                        Risk
                      </p>
                      <p className="mt-1 leading-relaxed">{item.riskDetail}</p>
                    </div>
                  </div>

                  {/* Evidence & Source */}
                  <div className="rounded-xl border border-border bg-card p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Attached Evidence & Verification Source
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline">{item.source.system}</Badge>
                        {item.source.href ? (
                          <Link href={item.source.href} className="font-mono text-[11px] font-medium text-primary hover:underline">
                            {item.source.reference} →
                          </Link>
                        ) : (
                          <span className="font-mono text-[11px] text-muted-foreground">{item.source.reference}</span>
                        )}
                      </div>
                    </div>
                    <ul className="flex flex-wrap gap-2">
                      {item.evidence.map((ev, idx) => (
                        <li key={idx} className="inline-flex items-center gap-1.5 rounded-lg bg-muted/60 px-2.5 py-1">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          <span>{ev}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Resolution notes if already handled */}
                  {item.rejectionReason && (
                    <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                      <span className="font-semibold">Rejection reason:</span> {item.rejectionReason}
                    </div>
                  )}
                  {item.ownerQuestion && (
                    <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                      <span className="font-semibold">Question sent to agent:</span> {item.ownerQuestion}
                    </div>
                  )}
                  {item.editedNotes && (
                    <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                      <span className="font-semibold">Approved with edits:</span> {item.editedNotes}
                    </div>
                  )}

                  {/* Actions */}
                  {item.status === "pending" && (
                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setQuestionTarget(item);
                          setQuestionText("");
                        }}
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> Ask a question
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditTarget(item);
                          setEditNotes("");
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit & approve
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          setRejectTarget(item);
                          setRejectReason("");
                        }}
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </Button>
                      <Button size="sm" variant="success" onClick={() => handleApproveClick(item)}>
                        {item.risk === "red" ? <Lock className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                        {item.risk === "red" ? "Approve with 2FA" : "Approve"}
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Red Item 2FA Confirmation Dialog */}
      <Dialog
        open={!!twoFaTarget}
        onClose={() => setTwoFaTarget(null)}
        title="2FA Verification Required (Red Approval)"
        description={`Confirm high-risk action ${twoFaTarget?.item.id}: ${twoFaTarget?.item.title}`}
      >
        <form onSubmit={confirmTwoFa} className="space-y-4">
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
            <p className="font-semibold">Risk Summary:</p>
            <p className="mt-1">{twoFaTarget?.item.riskDetail}</p>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium" htmlFor="twofa-code">
              6-Digit Authenticator Code
            </label>
            <Input
              id="twofa-code"
              autoFocus
              maxLength={6}
              inputMode="numeric"
              placeholder="123456"
              value={twoFaCode}
              onChange={(e) => {
                setTwoFaCode(e.target.value.replace(/\D/g, ""));
                setTwoFaError("");
              }}
              className="font-mono tracking-[0.35em] text-center text-base"
            />
            <p className="text-[11px] text-muted-foreground">
              Enter the current RFC 6238 TOTP code from the authenticator app enrolled in Settings → Security.
            </p>
            {twoFaError && <p className="text-xs text-rose-600">{twoFaError}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setTwoFaTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive">
              <Lock className="h-3.5 w-3.5" /> Verify 2FA & Approve
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Reject Reason Dialog */}
      <Dialog
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title={`Reject ${rejectTarget?.id}`}
        description="Provide a short reason so the agent learns and logs it in memory."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!rejectTarget || !rejectReason.trim()) return;
            void rejectItem(rejectTarget.id, rejectReason.trim());
            setRejectTarget(null);
          }}
          className="space-y-4"
        >
          <Textarea
            required
            placeholder="Why is this action being rejected?"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive">
              Reject Action
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Ask Question Dialog */}
      <Dialog
        open={!!questionTarget}
        onClose={() => setQuestionTarget(null)}
        title={`Ask Agent a Question (${questionTarget?.id})`}
        description="The approval will pause while the agent prepares a detailed reply."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!questionTarget || !questionText.trim()) return;
            void askApprovalQuestion(questionTarget.id, questionText.trim());
            setQuestionTarget(null);
          }}
          className="space-y-4"
        >
          <Textarea
            required
            placeholder="What do you need the agent to clarify?"
            value={questionText}
            onChange={(e) => setQuestionText(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setQuestionTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Send Question</Button>
          </div>
        </form>
      </Dialog>

      {/* Edit & Approve Dialog */}
      <Dialog
        open={!!editTarget}
        onClose={() => setEditTarget(null)}
        title={`Edit & Approve (${editTarget?.id})`}
        description="Add constraints or parameter overrides before approving."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editTarget || !editNotes.trim()) return;
            const target = editTarget;
            setEditTarget(null);
            handleApproveClick(target, editNotes.trim());
          }}
          className="space-y-4"
        >
          <Textarea
            required
            placeholder="Constraints or overrides the agent must follow when executing this action."
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="success">
              {editTarget?.risk === "red" ? "Continue to 2FA" : "Save & Approve"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
