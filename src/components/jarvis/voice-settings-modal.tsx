"use client";

import React, { useState } from "react";
import {
  Volume2,
  VolumeX,
  Info,
  ExternalLink,
  CheckCircle2,
  Play,
  KeyRound,
  Sparkles,
} from "lucide-react";
import { Badge, Button, Input, Progress, Select } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import type { JarvisVoiceMode, JarvisVoicePrefs, VoiceProviderId } from "@/lib/types";

export interface VoiceEntitlementState {
  plan: "Free" | "Pro" | "Team";
  entitled: boolean;
  entitlementSource: "admin_enabled" | "admin_disabled" | "plan_included" | "plan_locked";
  override: "inherit" | "enabled" | "disabled";
  charsUsed: number;
  charLimit: number;
  prefs: JarvisVoicePrefs;
  byokKeys: Record<VoiceProviderId, { connected: boolean; maskedPreview: string | null }>;
}

const PROVIDER_GUIDES: Record<
  VoiceProviderId,
  { name: string; url: string; steps: string[]; note: string }
> = {
  elevenlabs: {
    name: "ElevenLabs",
    url: "https://elevenlabs.io/app/settings/api-keys",
    steps: [
      "Sign in at elevenlabs.io and open Developers → API Keys.",
      "Click 'Create API Key' and enable the Text-to-Speech scope.",
      "Copy the key and paste it below — encrypted with AES-256-GCM bound to your workspace.",
    ],
    note: "Billed on your ElevenLabs account; check ElevenLabs commercial terms for production use.",
  },
  deepgram: {
    name: "Deepgram Aura",
    url: "https://console.deepgram.com/",
    steps: [
      "Sign up at console.deepgram.com.",
      "Navigate to Manage → API Keys → Create a New API Key.",
      "Copy the key and paste it below for ultra-low-latency Aura neural voices.",
    ],
    note: "Low-latency streaming neural TTS, billed on your Deepgram account.",
  },
  cartesia: {
    name: "Cartesia Sonic",
    url: "https://play.cartesia.ai/keys",
    steps: [
      "Open play.cartesia.ai/keys and sign in to your Cartesia workspace.",
      "Click 'Create API Key' and copy your secret token.",
      "Paste it below to enable Cartesia Sonic low-latency speech.",
    ],
    note: "Sub-100ms neural voice synthesis ideal for conversational executive briefings.",
  },
  openai: {
    name: "OpenAI TTS",
    url: "https://platform.openai.com/api-keys",
    steps: [
      "Open platform.openai.com/api-keys and click 'Create new secret key'.",
      "Or click 'Reuse Workspace OpenAI Key' if you already connected OpenAI in Settings.",
      "Paste the key below to use OpenAI tts-1 executive voices.",
    ],
    note: "Billed directly on your OpenAI account with zero platform markup.",
  },
};

const PERSONAS = [
  { id: "en-US-GuyNeural", label: "Jarvis Executive (Male · US)" },
  { id: "en-GB-RyanNeural", label: "Jarvis British (Male · UK)" },
  { id: "en-US-AriaNeural", label: "Athena Executive (Female · US)" },
  { id: "en-GB-SoniaNeural", label: "Clara Strategic (Female · UK)" },
];

let activeJarvisAudio: HTMLAudioElement | null = null;
let jarvisAudioListener: ((el: HTMLAudioElement) => void) | null = null;

/**
 * Registers a callback invoked with each Jarvis speech <audio> element right before playback,
 * so the UI can attach a Web Audio AnalyserNode for a real output level meter.
 */
export function setJarvisAudioListener(cb: ((el: HTMLAudioElement) => void) | null): void {
  jarvisAudioListener = cb;
}

export function stopJarvisSpeech(): void {
  if (activeJarvisAudio) {
    try {
      activeJarvisAudio.pause();
      activeJarvisAudio.currentTime = 0;
    } catch {}
    activeJarvisAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

export async function playJarvisSpeech(
  text: string,
  overridePrefs?: Partial<JarvisVoicePrefs>
): Promise<{ played: boolean; provider?: string; note?: string }> {
  stopJarvisSpeech();
  const res = await fetch("/api/jarvis/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, overridePrefs }),
  });

  const contentType = res.headers.get("content-type") || "";
  if (res.ok && contentType.includes("audio/")) {
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeJarvisAudio = audio;
    try {
      jarvisAudioListener?.(audio);
    } catch {}
    const provider = res.headers.get("x-voice-provider") || "audio";
    return await new Promise((resolve) => {
      const cleanup = () => {
        URL.revokeObjectURL(url);
        if (activeJarvisAudio === audio) activeJarvisAudio = null;
      };
      audio.onended = () => {
        cleanup();
        resolve({ played: true, provider });
      };
      audio.onerror = () => {
        cleanup();
        resolve({ played: false, provider });
      };
      audio.play().catch(() => {
        cleanup();
        resolve({ played: false, provider });
      });
    });
  }

  const data = (await res.json().catch(() => ({}))) as {
    mode?: string;
    fallback?: string;
    text?: string;
    reason?: string;
  };
  if (data.mode === "off") return { played: false };

  if (data.fallback === "browser_tts" && typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(data.text || text);
    utter.rate = overridePrefs?.speed ?? 1.0;
    return await new Promise((resolve) => {
      utter.onend = () => resolve({ played: true, provider: "browser_tts", note: data.reason });
      utter.onerror = () => resolve({ played: false, provider: "browser_tts", note: data.reason });
      window.speechSynthesis.speak(utter);
    });
  }

  return { played: false, note: data.reason };
}

export function JarvisVoiceSettingsModal({
  open,
  onClose,
  entitlement,
  onUpdated,
}: {
  open: boolean;
  onClose: () => void;
  entitlement: VoiceEntitlementState | null;
  onUpdated: (next: VoiceEntitlementState) => void;
}) {
  const [mode, setMode] = useState<JarvisVoiceMode>(entitlement?.prefs.mode ?? "off");
  const [provider, setProvider] = useState<VoiceProviderId>(entitlement?.prefs.provider ?? "openai");
  const [voiceId, setVoiceId] = useState(entitlement?.prefs.voiceId ?? "en-US-GuyNeural");
  const [speed, setSpeed] = useState(entitlement?.prefs.speed ?? 1.0);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  React.useEffect(() => {
    if (entitlement) {
      setMode(entitlement.prefs.mode);
      setProvider(entitlement.prefs.provider);
      setVoiceId(entitlement.prefs.voiceId);
      setSpeed(entitlement.prefs.speed);
    }
  }, [entitlement, open]);

  const guide = PROVIDER_GUIDES[provider];
  const currentKeyState = entitlement?.byokKeys[provider];
  const charPct =
    entitlement && entitlement.charLimit > 0
      ? Math.min(100, Math.round((entitlement.charsUsed / entitlement.charLimit) * 100))
      : 0;

  const saveAll = async (includeKey = false) => {
    setSaving(true);
    setStatusMsg("");
    const body: Record<string, unknown> = {
      prefs: { mode, provider, voiceId, speed },
    };
    if (includeKey && apiKeyDraft.trim().length >= 8) {
      body.saveByokKey = { provider, apiKey: apiKeyDraft.trim() };
    }
    const res = await fetch("/api/jarvis/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (res.ok) {
      const next = (await res.json()) as VoiceEntitlementState;
      onUpdated(next);
      setApiKeyDraft("");
      setStatusMsg(includeKey ? `${guide.name} key encrypted & voice preferences saved.` : "Voice preferences saved.");
    }
  };

  const handleTestVoice = async () => {
    setTesting(true);
    setStatusMsg("");
    const res = await playJarvisSpeech(
      "Hello. This is Jarvis, your executive AI chief of staff. All systems are online.",
      { mode: mode === "off" ? "platform" : mode, provider, voiceId, speed }
    );
    setTesting(false);
    if (res.note) setStatusMsg(`Fallback active: ${res.note}`);
    else if (res.played) setStatusMsg(`Playing test phrase via ${res.provider}.`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Jarvis Voice & Speech Settings"
      description="Choose Text-Only mode, Built-in Platform Voice (Edge Neural TTS), or Bring Your Own Key (BYOK)."
    >
      <div className="space-y-4 text-xs">
        {/* 1. Mode Selector */}
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "off", label: "Text Only", icon: VolumeX },
              { id: "platform", label: "Built-in Voice", icon: Sparkles },
              { id: "byok", label: "BYOK Key", icon: KeyRound },
            ] as const
          ).map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`flex flex-col items-center gap-1 rounded-xl border p-3 font-semibold transition-all ${
                  active ? "border-primary bg-primary/10 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* 2. Built-in Platform Voice Details */}
        {mode === "platform" && entitlement && (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Built-in Platform Voice (Edge Neural TTS)</span>
              <Badge variant={entitlement.entitled ? "green" : "yellow"}>
                {entitlement.entitlementSource === "admin_enabled"
                  ? "Enabled by Admin"
                  : entitlement.entitlementSource === "plan_included"
                  ? `Included in ${entitlement.plan}`
                  : "Requires Pro Plan or BYOK"}
              </Badge>
            </div>
            {entitlement.entitled ? (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>Monthly Character Allowance</span>
                  <span className="font-mono font-semibold text-foreground">
                    {entitlement.charsUsed.toLocaleString()} / {entitlement.charLimit.toLocaleString()} chars
                  </span>
                </div>
                <Progress value={charPct} className="h-1.5" />
              </div>
            ) : (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Built-in Platform Voice is not enabled on the {entitlement.plan} plan. Upgrade in Settings → Billing or switch to <strong>BYOK Key</strong>.
              </p>
            )}
          </div>
        )}

        {/* 3. BYOK Voice Provider Configuration + Interactive ⓘ Guide */}
        {mode === "byok" && (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="font-semibold">Voice Provider</label>
              {provider === "openai" && entitlement?.byokKeys.openai?.connected && (
                <Badge variant="green" className="text-[10px]">
                  <CheckCircle2 className="h-3 w-3 mr-0.5" /> Workspace OpenAI Key Ready
                </Badge>
              )}
            </div>
            <Select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as VoiceProviderId);
                setGuideOpen(false);
              }}
              className="w-full"
            >
              <option value="elevenlabs">ElevenLabs (Turbo v2.5)</option>
              <option value="deepgram">Deepgram Aura</option>
              <option value="cartesia">Cartesia Sonic (Ultra-low latency)</option>
              <option value="openai">OpenAI TTS (Reuse Workspace Key)</option>
            </Select>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-medium">
                  {guide.name} API Key{" "}
                  {currentKeyState?.maskedPreview && (
                    <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 ml-1">
                      ({currentKeyState.maskedPreview})
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setGuideOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                  title="How to get API key"
                >
                  <Info className="h-3.5 w-3.5" /> How to get API key
                </button>
              </div>

              {guideOpen && (
                <div className="rounded-lg border border-primary/30 bg-primary/[0.05] p-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-foreground">{guide.name} Setup Guide</span>
                    <a
                      href={guide.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      Open Portal <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <ol className="list-decimal pl-4 space-y-0.5 text-muted-foreground">
                    {guide.steps.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                  <p className="text-[10px] text-muted-foreground pt-0.5">{guide.note}</p>
                </div>
              )}

              <div className="flex gap-2">
                <Input
                  type="password"
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={currentKeyState?.connected ? "Enter new key to rotate..." : `Paste ${guide.name} API key...`}
                  className="font-mono text-xs flex-1"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving || apiKeyDraft.trim().length < 8}
                  onClick={() => void saveAll(true)}
                >
                  Verify &amp; Save
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* 4. Persona & Speed */}
        {mode !== "off" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="font-medium">Executive Voice Persona</label>
              <Select value={voiceId} onChange={(e) => setVoiceId(e.target.value)} className="w-full">
                {PERSONAS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between">
                <label className="font-medium">Speech Speed</label>
                <span className="font-mono font-semibold">{speed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.9}
                max={1.2}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full accent-primary mt-2"
              />
            </div>
          </div>
        )}

        {statusMsg && <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">{statusMsg}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button type="button" size="sm" variant="outline" disabled={testing} onClick={() => void handleTestVoice()}>
            {testing ? <Volume2 className="h-3.5 w-3.5 animate-pulse" /> : <Play className="h-3.5 w-3.5" />}
            {testing ? "Testing..." : "Test Voice"}
          </Button>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button type="button" size="sm" disabled={saving} onClick={() => void saveAll(false)}>
              {saving ? "Saving..." : "Save Voice Settings"}
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
