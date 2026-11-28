import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/http-errors";
import { getWorkspaceModels } from "@/lib/server/model-catalog";

export const dynamic = "force-dynamic";

/** Live discovered models for the workspace's connected providers only. */
export async function GET() {
  try {
    const session = await requireSession();
    return NextResponse.json(await getWorkspaceModels(session.workspaceId));
  } catch (err) {
    return errorResponse(err);
  }
}
