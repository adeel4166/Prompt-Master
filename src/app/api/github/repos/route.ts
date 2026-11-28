import { NextResponse } from "next/server";
import { requireSession } from "@/lib/server/auth";
import { listWorkspaceRepos } from "@/lib/server/github";
import { errorResponse } from "@/lib/server/http-errors";

export async function GET() {
  try {
    const session = await requireSession();
    const result = await listWorkspaceRepos(session.workspaceId);
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
