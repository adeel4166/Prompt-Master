import { NextResponse } from "next/server";
import { z } from "zod";
import { getUserTotpSecret, requireSession, verifyTotpToken } from "@/lib/server/auth";
import { mergeApprovedPullRequest } from "@/lib/server/github";
import { recordRejectionFeedbackMemory } from "@/lib/server/knowledge-rag";
import { withWorkspaceScope } from "@/lib/server/tenant-db";
import { errorResponse } from "@/lib/server/http-errors";

const approvalActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    editedNotes: z.string().optional(),
    totpCode: z.string().optional(),
  }),
  z.object({ action: z.literal("reject"), reason: z.string().min(1) }),
  z.object({ action: z.literal("question"), question: z.string().min(1) }),
]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireSession();
    const { id } = await context.params;
    const body = await request.json();
    const parsed = approvalActionSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "Invalid approval action" }, { status: 400 });

    const tenant = withWorkspaceScope(session.workspaceId);
    const item = await tenant.approvals.getById(id);
    if (!item) return NextResponse.json({ error: "Approval not found" }, { status: 404 });

    if (parsed.data.action === "approve") {
      let twoFactorVerified = false;
      if (item.risk === "red") {
        const secret = await getUserTotpSecret(session.userId, session.workspaceId);
        if (!secret) {
          return NextResponse.json(
            { error: "Red approvals require two-factor authentication. Enable 2FA in Settings → Security first." },
            { status: 403 }
          );
        }
        if (parsed.data.totpCode) {
          twoFactorVerified = verifyTotpToken(parsed.data.totpCode, secret);
        }
        if (!twoFactorVerified) {
          return NextResponse.json(
            { error: "Red approval requires a valid 6-digit TOTP 2FA code." },
            { status: 403 }
          );
        }
      } else {
        twoFactorVerified = session.twoFactorVerified;
      }

      // Merge on GitHub FIRST; only mark the approval approved once GitHub confirms the merge.
      let mergeResult: { merged: boolean; sha: string; liveGitHubMerge: boolean; repoFullName: string; prNumber: number } | null = null;
      if (item.source.repoFullName && item.source.prNumber) {
        const merged = await mergeApprovedPullRequest({
          workspaceId: session.workspaceId,
          repoFullName: item.source.repoFullName,
          prNumber: item.source.prNumber,
          commitTitle: `${item.title} (Approved by ${session.name})`,
          actor: session.name,
        });
        mergeResult = {
          ...merged,
          repoFullName: item.source.repoFullName,
          prNumber: item.source.prNumber,
        };
      }

      const updated = await tenant.approvals.updateStatus(id, "approved", {
        twoFactorVerified,
        payloadPatch: parsed.data.editedNotes ? { editedNotes: parsed.data.editedNotes } : undefined,
      });
      if (mergeResult && item.source.taskId) {
        await tenant.projectTasks.update(item.source.taskId, { kanbanStage: "done" });
      }

      await tenant.auditLogs.insert({
        actor: session.name,
        action: item.risk === "red" ? "APPROVAL_RED_APPROVED_2FA" : "APPROVAL_APPROVED",
        target: `${item.id} — ${item.title}`,
        metadata: {
          risk: item.risk,
          twoFactorVerified,
          prMerged: Boolean(mergeResult?.merged),
          prNumber: mergeResult?.prNumber,
        },
      });
      return NextResponse.json({ approval: updated, mergeResult });
    }

    if (parsed.data.action === "reject") {
      const updated = await tenant.approvals.updateStatus(id, "rejected", {
        payloadPatch: { rejectionReason: parsed.data.reason },
      });
      await recordRejectionFeedbackMemory({
        workspaceId: session.workspaceId,
        approvalTitle: item.title,
        rejectionReason: parsed.data.reason,
        actor: session.name,
      }).catch(() => {});
      await tenant.auditLogs.insert({
        actor: session.name,
        action: "APPROVAL_REJECTED",
        target: `${item.id}: ${parsed.data.reason}`,
      });
      return NextResponse.json({ approval: updated });
    }

    const updated = await tenant.approvals.updateStatus(id, "questioned", {
      payloadPatch: { ownerQuestion: parsed.data.question },
    });
    await tenant.auditLogs.insert({
      actor: session.name,
      action: "APPROVAL_QUESTIONED",
      target: item.id,
      metadata: { question: parsed.data.question },
    });
    return NextResponse.json({ approval: updated });
  } catch (err) {
    return errorResponse(err);
  }
}
