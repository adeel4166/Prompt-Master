"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, Ban, Trash2, RefreshCw } from "lucide-react";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";

interface AdminSkillRow {
  id: string;
  workspaceName: string;
  slug: string;
  name: string;
  category: string;
  sourceType: string;
  sourceRef: string | null;
  securityStatus: "verified" | "review_required" | "blocked";
  version: string;
  createdAt: string;
}

export default function AdminSkillsModerationPage() {
  const [skills, setSkills] = useState<AdminSkillRow[]>([]);

  const load = async () => {
    const res = await fetch("/api/admin/skills");
    if (res.ok) {
      const data = (await res.json()) as { skills: AdminSkillRow[] };
      setSkills(data.skills);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const moderate = async (id: string, body: Record<string, unknown>) => {
    await fetch("/api/admin/skills", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...body }),
    });
    void load();
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Global Skills Marketplace &amp; Security Moderation</h1>
          <p className="text-xs text-muted-foreground">
            Audit, verify, block, or remove imported `SKILL.md` skills across all workspaces (metadata only).
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Skill</th>
                <th className="px-4 py-3">Workspace</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Security Status</th>
                <th className="px-4 py-3 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {skills.map((sk) => (
                <tr key={sk.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <p className="font-semibold">{sk.name}</p>
                    <p className="font-mono text-[10px] text-muted-foreground">{sk.slug} · v{sk.version}</p>
                  </td>
                  <td className="px-4 py-3">{sk.workspaceName}</td>
                  <td className="px-4 py-3">
                    <Badge variant="outline" className="text-[10px]">{sk.sourceType}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={sk.securityStatus === "verified" ? "green" : sk.securityStatus === "review_required" ? "yellow" : "red"}>
                      {sk.securityStatus}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1">
                    {sk.securityStatus !== "verified" && (
                      <Button size="sm" variant="success" className="h-7 text-[11px]" onClick={() => void moderate(sk.id, { securityStatus: "verified" })}>
                        <ShieldCheck className="h-3 w-3" /> Verify
                      </Button>
                    )}
                    {sk.securityStatus !== "blocked" && (
                      <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void moderate(sk.id, { securityStatus: "blocked" })}>
                        <Ban className="h-3 w-3" /> Block
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 text-[11px] text-rose-600" onClick={() => void moderate(sk.id, { remove: true })}>
                      <Trash2 className="h-3 w-3" />
                    </Button>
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
