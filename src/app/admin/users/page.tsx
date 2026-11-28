"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, Ban, KeyRound, LogOut } from "lucide-react";
import { Badge, Button, Card, CardContent } from "@/components/ui/primitives";

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  workspacesCount: number;
  totpEnabled: boolean;
  isSuperAdmin: boolean;
  status: "active" | "banned";
  lastLoginAt: string | null;
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);

  const load = async () => {
    const res = await fetch("/api/admin/users");
    if (res.ok) {
      const data = (await res.json()) as { users: AdminUserRow[] };
      setUsers(data.users);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const act = async (id: string, body: Record<string, unknown>) => {
    await fetch(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    void load();
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Users &amp; Access Control</h1>
        <p className="text-xs text-muted-foreground">
          Manage platform accounts, emergency 2FA resets, Super Admin grants, and forced session revocations.
        </p>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Role &amp; Status</th>
                <th className="px-4 py-3">2FA</th>
                <th className="px-4 py-3">Workspaces</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <p className="font-semibold">{u.name}</p>
                    <p className="text-[11px] text-muted-foreground">{u.email}</p>
                  </td>
                  <td className="px-4 py-3 space-x-1">
                    {u.isSuperAdmin && <Badge variant="red">Super Admin</Badge>}
                    <Badge variant={u.status === "active" ? "green" : "red"}>{u.status}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant={u.totpEnabled ? "green" : "grey"}>{u.totpEnabled ? "Enabled" : "Off"}</Badge>
                  </td>
                  <td className="px-4 py-3 font-mono">{u.workspacesCount}</td>
                  <td className="px-4 py-3 text-right space-x-1">
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void act(u.id, { isSuperAdmin: !u.isSuperAdmin })}>
                      <ShieldCheck className="h-3 w-3" /> {u.isSuperAdmin ? "Revoke Admin" : "Grant Admin"}
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void act(u.id, { reset2fa: true })}>
                      <KeyRound className="h-3 w-3" /> Reset 2FA
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => void act(u.id, { forceLogout: true })}>
                      <LogOut className="h-3 w-3" /> Force Logout
                    </Button>
                    <Button size="sm" variant={u.status === "banned" ? "success" : "destructive"} className="h-7 text-[11px]" onClick={() => void act(u.id, { status: u.status === "banned" ? "active" : "banned" })}>
                      <Ban className="h-3 w-3" /> {u.status === "banned" ? "Unban" : "Ban"}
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
