"use client";

import React, { useEffect, useState } from "react";
import { Brain, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/api-client";
import { ModelPicker } from "@/components/ui/model-picker";

interface JarvisModelState {
  chosen: string | null;
  active: { model: string; provider: string } | null;
}

/** Which model Jarvis thinks with, picked from the workspace's live model catalog. Saves immediately. */
export function JarvisModelSetting() {
  const [state, setState] = useState<JarvisModelState | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void apiRequest<JarvisModelState>("/api/jarvis/model").then((r) => r.ok && r.data && setState(r.data));
  }, []);

  const save = async (model: string | null) => {
    setSaving(true);
    setMsg(null);
    const r = await apiRequest<JarvisModelState>("/api/jarvis/model", { method: "POST", body: { model } });
    setSaving(false);
    if (r.ok && r.data) {
      setState(r.data);
      setMsg({ ok: true, text: model ? "Saved. Jarvis uses this model from the next message." : "Saved. Jarvis picks the best balanced model automatically." });
    } else {
      setMsg({ ok: false, text: r.error ?? "Could not save the model." });
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Brain className="h-3.5 w-3.5 text-primary" /> Jarvis model
        </p>
        {saving ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
        ) : state?.active ? (
          <span className="truncate font-mono text-[10.5px] text-muted-foreground">Active: {state.active.model}</span>
        ) : null}
      </div>
      <ModelPicker
        value={state?.chosen ?? null}
        onChange={(id) => void save(id)}
        allowClear
        clearLabel="Automatic (best balanced model you have)"
        disabled={!state || saving}
      />
      {msg && <p className={`text-[11px] ${msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>{msg.text}</p>}
    </div>
  );
}
