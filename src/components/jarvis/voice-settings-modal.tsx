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
import { JarvisModelSetting } from "./jarvis-model-setting";
import type { JarvisVoiceMode, JarvisVoicePrefs, VoiceProviderId } from "@/lib/types";
import {
  DEFAULT_URDU_VOICE,
  JARVIS_VOICES,
  LISTEN_LANGUAGES,
  cleanTextForSpeech,
  findVoice,
  matchingUrduVoice,
  pickVoiceForText,
  voiceReadsUrduScript,
} from "@/lib/voice-catalog";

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

const VOICE_GROUPS = Array.from(new Set(JARVIS_VOICES.map((v) => v.language)));

/** Speaks with the browser's own voices (free, on-device), choosing a voice for the language. */
function speakInBrowser(text: string, lang: string, rate: number): Promise<boolean> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve(false);
  const synth = window.speechSynthesis;
  synth.cancel();
  const voices = synth.getVoices();
  const base = lang.split("-")[0];
  const voice =
    voices.find((v) => v.lang.replace("_", "-") === lang) ?? voices.find((v) => v.lang.toLowerCase().startsWith(base)) ?? null;
  // Long replies are spoken sentence by sentence: some browsers cut utterances off after ~15s.
  const chunks = text.match(/[^.!?۔؟\n]+[.!?۔؟]?/g)?.map((c) => c.trim()).filter(Boolean) ?? [text];
  const gen = speechGeneration;
  return new Promise((resolve) => {
    let i = 0;
    const next = () => {
      if (gen !== speechGeneration) return resolve(false);
      if (i >= chunks.length) return resolve(true);
      const chunk = chunks[i++];
      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = voice?.lang ?? lang;
      if (voice) u.voice = voice;
      u.rate = rate;
      // Some browsers never fire onend (known Chrome/iOS bugs); a watchdog keeps Jarvis from hanging.
      let settled = false;
      const watchdog = setTimeout(() => {
        if (!settled) {
          settled = true;
          next();
        }
      }, 4000 + chunk.length * 110);
      u.onend = () => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        next();
      };
      u.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve(i > 1);
      };
      synth.speak(u);
    };
    next();
  });
}

/**
 * One shared <audio> element for all Jarvis speech. Mobile browsers (iPhone Safari above all) only
 * let a page play sound from an element that was first started inside a tap. The reply audio arrives
 * seconds after the tap (after the model and the voice service answer), so a fresh `new Audio()` would
 * be blocked. `unlockJarvisAudio()` is called on every tap that can lead to speech (send, mic, speak)
 * and primes this element with a silent clip; later replies reuse it and are allowed to play.
 */
let sharedAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let speechGeneration = 0;
let resolveActive: ((r: { played: boolean; provider?: string; note?: string }) => void) | null = null;
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = "auto";
    sharedAudio.setAttribute("playsinline", "true");
  }
  return sharedAudio;
}

/** Call synchronously inside a user gesture (click/tap) so later, delayed speech is allowed to play. */
export function unlockJarvisAudio(): void {
  const el = getSharedAudio();
  if (!el || audioUnlocked) return;
  try {
    el.muted = true;
    el.src = SILENT_WAV;
    const p = el.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        audioUnlocked = true;
        el.pause();
        el.muted = false;
      }).catch(() => {
        el.muted = false;
      });
    }
  } catch {
    el.muted = false;
  }
  // Device voices (speechSynthesis) need the same priming on iOS.
  try {
    if ("speechSynthesis" in window && !window.speechSynthesis.speaking) {
      const u = new SpeechSynthesisUtterance(" ");
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
  } catch {}
}

/** Kept for API compatibility; output metering now uses a synthetic level (no Web Audio routing). */
export function setJarvisAudioListener(_cb: ((el: HTMLAudioElement) => void) | null): void {}

/** Streaming speech waits on these; stopJarvisSpeech() wakes them so nothing hangs. */
const stopListeners = new Set<() => void>();

export function stopJarvisSpeech(): void {
  speechGeneration++;
  for (const l of Array.from(stopListeners)) l();
  stopListeners.clear();
  if (sharedAudio) {
    try {
      sharedAudio.pause();
    } catch {}
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
  if (resolveActive) {
    const r = resolveActive;
    resolveActive = null;
    r({ played: false, note: "stopped" });
  }
}

export async function playJarvisSpeech(
  text: string,
  overridePrefs?: Partial<JarvisVoicePrefs>
): Promise<{ played: boolean; provider?: string; note?: string; blocked?: boolean }> {
  stopJarvisSpeech();
  const gen = speechGeneration;
  let res: Response;
  try {
    res = await fetch("/api/jarvis/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, overridePrefs }),
    });
  } catch {
    return { played: false, note: "Network error while fetching the voice." };
  }
  // The user stopped or a newer reply started while the voice was being generated.
  if (gen !== speechGeneration) return { played: false, note: "stopped" };

  const contentType = res.headers.get("content-type") || "";
  if (res.ok && contentType.includes("audio/")) {
    const blob = await res.blob();
    if (gen !== speechGeneration) return { played: false, note: "stopped" };
    const url = URL.createObjectURL(blob);
    const audio = getSharedAudio()!;
    const provider = res.headers.get("x-voice-provider") || "audio";
    return await new Promise((resolve) => {
      let done = false;
      const finish = (r: { played: boolean; provider?: string; note?: string; blocked?: boolean }) => {
        if (done) return;
        done = true;
        audio.onended = null;
        audio.onerror = null;
        if (resolveActive === wrapped) resolveActive = null;
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve(r);
      };
      const wrapped = (r: { played: boolean; provider?: string; note?: string }) => finish(r);
      resolveActive = wrapped;
      audio.onended = () => finish({ played: true, provider });
      audio.onerror = () => finish({ played: false, provider, note: "The browser could not play the voice audio." });
      audio.muted = false;
      audio.src = url;
      audio.play().catch((err: unknown) => {
        const blocked = (err as { name?: string })?.name === "NotAllowedError";
        finish({
          played: false,
          provider,
          blocked,
          note: blocked ? "Your browser blocked sound. Tap Speak on the reply to hear it." : "The browser could not play the voice audio.",
        });
      });
    });
  }

  const data = (await res.json().catch(() => ({}))) as {
    mode?: string;
    fallback?: string;
    text?: string;
    reason?: string;
    lang?: string;
  };
  if (data.mode === "off") return { played: false };

  if (data.fallback === "browser_tts") {
    const played = await speakInBrowser(data.text || cleanTextForSpeech(text), data.lang || "en-US", overridePrefs?.speed ?? 1.0);
    return { played, provider: "browser_tts", note: played ? undefined : "This browser has no built-in voice for that language." };
  }

  // Server voice failed (quota, provider error): fall back to the device voice so Jarvis still speaks.
  if (!res.ok && data.reason) {
    const clean = cleanTextForSpeech(text);
    const lang = overridePrefs?.voiceId
      ? pickVoiceForText(clean, { voiceId: overridePrefs.voiceId, urduVoiceId: overridePrefs.urduVoiceId, autoLanguage: overridePrefs.autoLanguage }).lang
      : "en-US";
    const played = await speakInBrowser(clean, lang, overridePrefs?.speed ?? 1.0);
    return { played, provider: "browser_tts", note: `${data.reason}${played ? " (used your device voice instead)" : ""}` };
  }

  return { played: false, note: data.reason };
}

// ─────────────────────────────────────────────────────────────────────────────
// Streaming speech: Jarvis starts talking after its first sentence, not after the whole reply.
// ─────────────────────────────────────────────────────────────────────────────

type SpeechResult = { played: boolean; provider?: string; note?: string; blocked?: boolean };

type FetchedSpeech =
  | { kind: "audio"; blob: Blob; provider: string }
  | { kind: "browser"; text: string; lang: string }
  | { kind: "off" }
  | { kind: "error"; reason: string };

async function fetchSpeech(text: string, overridePrefs?: Partial<JarvisVoicePrefs>): Promise<FetchedSpeech> {
  let res: Response;
  try {
    res = await fetch("/api/jarvis/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, overridePrefs }),
    });
  } catch {
    return { kind: "error", reason: "Network error while fetching the voice." };
  }
  const contentType = res.headers.get("content-type") || "";
  if (res.ok && contentType.includes("audio/")) {
    try {
      return { kind: "audio", blob: await res.blob(), provider: res.headers.get("x-voice-provider") || "audio" };
    } catch {
      return { kind: "error", reason: "The voice audio was cut off." };
    }
  }
  const data = (await res.json().catch(() => ({}))) as { mode?: string; fallback?: string; text?: string; reason?: string; lang?: string };
  if (data.mode === "off") return { kind: "off" };
  if (data.fallback === "browser_tts") return { kind: "browser", text: data.text || cleanTextForSpeech(text), lang: data.lang || "en-US" };
  return { kind: "error", reason: data.reason || `Voice service error (${res.status})` };
}

/** Plays one clip on the shared (unlocked) audio element; resolves when it ends or is stopped. */
function playBlobOnShared(blob: Blob, provider: string, gen: number): Promise<SpeechResult> {
  if (gen !== speechGeneration) return Promise.resolve({ played: false, note: "stopped" });
  const url = URL.createObjectURL(blob);
  const audio = getSharedAudio()!;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: SpeechResult) => {
      if (done) return;
      done = true;
      audio.onended = null;
      audio.onerror = null;
      if (resolveActive === wrapped) resolveActive = null;
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      resolve(r);
    };
    const wrapped = (r: SpeechResult) => finish(r);
    resolveActive = wrapped;
    audio.onended = () => finish({ played: true, provider });
    audio.onerror = () => finish({ played: false, provider, note: "The browser could not play the voice audio." });
    audio.muted = false;
    audio.src = url;
    audio.play().catch((err: unknown) => {
      const blocked = (err as { name?: string })?.name === "NotAllowedError";
      finish({
        played: false,
        provider,
        blocked,
        note: blocked ? "Your browser blocked sound. Tap Speak on the reply to hear it." : "The browser could not play the voice audio.",
      });
    });
  });
}

const HAS_SPEAKABLE = /[\p{L}\p{N}]/u;
/** Sentence end: . ! ? ۔ ؟ followed by whitespace, or a line break. */
const SENTENCE_END = /[.!?۔؟…](?=\s)|\n/g;
/** Softer break for very long sentences: comma, Urdu comma, semicolon, colon or dash. */
const SOFT_BREAK = /[,،;:–—](?=\s)/g;

function lastMatchEnd(re: RegExp, text: string, from: number, to: number): number {
  re.lastIndex = 0;
  let best = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end > to) break;
    if (end >= from) best = end;
  }
  return best;
}

function firstMatchEnd(re: RegExp, text: string, from: number): number {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (end >= from) return end;
  }
  return -1;
}

export interface JarvisSpeechStream {
  /** Adds streamed reply text; complete sentences are voiced right away. */
  push(text: string): void;
  /** No more text is coming. Resolves once everything has been spoken (or speech was stopped). */
  finish(): Promise<SpeechResult>;
  /** True once any reply text was handed to the stream. */
  readonly hasText: boolean;
}

/**
 * Speaks a reply while it is still being written. Text is cut into sentences; each sentence's
 * audio is requested as soon as it is complete (two at a time) and played in order on the shared
 * audio element, so there is no gap between sentences. stopJarvisSpeech() stops it.
 */
export function createJarvisSpeechStream(
  overridePrefs: Partial<JarvisVoicePrefs> | undefined,
  hooks: { onPlaybackStart?: () => void } = {}
): JarvisSpeechStream {
  stopJarvisSpeech();
  const gen = speechGeneration;
  let buffer = "";
  let ended = false;
  let hasText = false;
  let chunkCount = 0;
  const queue: { text: string; audio: Promise<FetchedSpeech> | null }[] = [];
  let inFlight = 0;
  let wake: (() => void) | null = null;
  const notify = () => {
    const w = wake;
    wake = null;
    w?.();
  };

  const startFetches = () => {
    for (const item of queue) {
      if (inFlight >= 2) break;
      if (item.audio) continue;
      inFlight++;
      item.audio = fetchSpeech(item.text, overridePrefs).finally(() => {
        inFlight--;
        startFetches();
      });
    }
    notify();
  };

  const enqueue = (text: string) => {
    const t = text.trim();
    if (!t || !HAS_SPEAKABLE.test(t)) return;
    chunkCount++;
    queue.push({ text: t, audio: null });
    startFetches();
  };

  /** Moves complete pieces from the buffer into the queue. */
  const cut = (final: boolean) => {
    for (;;) {
      if (!buffer) break;
      // The first piece is short so Jarvis starts talking fast; later ones are longer (fewer requests).
      const minLen = chunkCount === 0 ? 2 : 90;
      const maxLen = chunkCount === 0 ? 160 : 320;
      let end = firstMatchEnd(SENTENCE_END, buffer, minLen);
      if (end > maxLen) end = -1;
      if (end < 0 && buffer.length > maxLen) {
        end = lastMatchEnd(SENTENCE_END, buffer, minLen, maxLen);
        if (end < 0) end = lastMatchEnd(SOFT_BREAK, buffer, Math.min(minLen, 40), maxLen);
        if (end < 0) {
          const sp = buffer.lastIndexOf(" ", maxLen);
          end = sp > 20 ? sp + 1 : maxLen;
        }
      }
      if (end < 0) break;
      enqueue(buffer.slice(0, end));
      buffer = buffer.slice(end);
    }
    if (final && buffer) {
      enqueue(buffer);
      buffer = "";
    }
  };

  let onStop: () => void = () => {};
  const stopped = new Promise<null>((r) => {
    onStop = () => {
      r(null);
      notify();
    };
  });
  stopListeners.add(onStop);

  const player = (async (): Promise<SpeechResult> => {
    let playedAny = false;
    let provider: string | undefined;
    let note: string | undefined;
    let blocked = false;
    let index = 0;
    for (;;) {
      if (gen !== speechGeneration) return { played: playedAny, note: "stopped" };
      const item = queue[index];
      if (!item || !item.audio) {
        if (ended && index >= queue.length) break;
        await new Promise<void>((r) => (wake = r));
        continue;
      }
      const got = await Promise.race([item.audio, stopped]);
      index++;
      if (!got || gen !== speechGeneration) return { played: playedAny, note: "stopped" };
      if (got.kind === "off") continue;
      if (!playedAny) hooks.onPlaybackStart?.();
      let r: SpeechResult;
      if (got.kind === "audio") {
        r = await playBlobOnShared(got.blob, got.provider, gen);
      } else if (got.kind === "browser") {
        const ok = await speakInBrowser(got.text, got.lang, overridePrefs?.speed ?? 1.0);
        r = { played: ok, provider: "browser_tts", note: ok ? undefined : "This browser has no built-in voice for that language." };
      } else {
        // Server voice failed for this sentence (quota, provider error): use the device voice for it.
        const clean = cleanTextForSpeech(item.text);
        const lang = overridePrefs?.voiceId
          ? pickVoiceForText(clean, { voiceId: overridePrefs.voiceId, urduVoiceId: overridePrefs.urduVoiceId, autoLanguage: overridePrefs.autoLanguage }).lang
          : "en-US";
        const ok = await speakInBrowser(clean, lang, overridePrefs?.speed ?? 1.0);
        r = { played: ok, provider: "browser_tts", note: `${got.reason}${ok ? " (used your device voice instead)" : ""}` };
      }
      if (r.note === "stopped" || gen !== speechGeneration) return { played: playedAny, note: "stopped" };
      if (r.played) {
        playedAny = true;
        provider = r.provider;
      }
      if (r.note && !note) note = r.note;
      if (r.blocked) {
        // The browser refuses sound until the next tap; trying the remaining sentences would fail too.
        blocked = true;
        break;
      }
    }
    return { played: playedAny, provider, note, blocked };
  })().finally(() => stopListeners.delete(onStop));

  return {
    push(text: string) {
      if (ended || gen !== speechGeneration || !text) return;
      hasText = true;
      buffer += text;
      cut(false);
    },
    finish() {
      if (!ended) {
        ended = true;
        cut(true);
        notify();
      }
      return player;
    },
    get hasText() {
      return hasText;
    },
  };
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
  const [urduVoiceId, setUrduVoiceId] = useState(entitlement?.prefs.urduVoiceId ?? DEFAULT_URDU_VOICE);
  const [autoLanguage, setAutoLanguage] = useState(entitlement?.prefs.autoLanguage ?? true);
  const [autoSpeak, setAutoSpeak] = useState(entitlement?.prefs.autoSpeak ?? true);
  const [listenLang, setListenLang] = useState(entitlement?.prefs.listenLang ?? "en-US");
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
      setUrduVoiceId(entitlement.prefs.urduVoiceId ?? DEFAULT_URDU_VOICE);
      setAutoLanguage(entitlement.prefs.autoLanguage ?? true);
      setAutoSpeak(entitlement.prefs.autoSpeak ?? true);
      setListenLang(entitlement.prefs.listenLang ?? "en-US");
    }
  }, [entitlement, open]);

  const guide = PROVIDER_GUIDES[provider];
  const mainReadsUrdu = voiceReadsUrduScript(findVoice(voiceId));
  const currentKeyState = entitlement?.byokKeys[provider];
  const charPct =
    entitlement && entitlement.charLimit > 0
      ? Math.min(100, Math.round((entitlement.charsUsed / entitlement.charLimit) * 100))
      : 0;

  const saveAll = async (includeKey = false) => {
    setSaving(true);
    setStatusMsg("");
    const body: Record<string, unknown> = {
      prefs: { mode, provider, voiceId, speed, urduVoiceId, autoLanguage, autoSpeak, listenLang },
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
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setStatusMsg(err.error || `Could not save (HTTP ${res.status}).`);
      return;
    }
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
    const testPrefs = { mode: mode === "off" ? ("browser" as const) : mode, provider, voiceId, speed, urduVoiceId, autoLanguage };
    const res = await playJarvisSpeech("Hello, I am Jarvis, your AI CEO. Aap ki company ke saare systems theek chal rahe hain.", testPrefs);
    if (res.played) await playJarvisSpeech("السلام علیکم، میں جاروس ہوں۔", testPrefs);
    setTesting(false);
    if (res.note) setStatusMsg(res.note);
    else if (res.played) setStatusMsg(`Played test phrase via ${res.provider === "platform_edge_tts" ? "the neural voice" : res.provider === "browser_tts" ? "your device voice" : res.provider}.`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Jarvis Settings"
      description="Which model Jarvis thinks with, and how it speaks and listens."
    >
      <div className="space-y-4 text-xs">
        <JarvisModelSetting />
        {/* 1. Mode Selector */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              { id: "off", label: "Text Only", icon: VolumeX },
              { id: "browser", label: "Device Voice (free)", icon: Volume2 },
              { id: "platform", label: "Neural Voice", icon: Sparkles },
              { id: "byok", label: "Own TTS Key", icon: KeyRound },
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

        {mode === "browser" && (
          <p className="rounded-xl border border-border bg-muted/30 p-3 text-[11px] text-muted-foreground">
            Uses the voices built into your phone or computer. Free and instant, but quality and Urdu support depend on the device (Chrome on Android and Edge on Windows usually include Urdu; many iPhones do not). For a consistent Urdu voice choose Neural Voice.
          </p>
        )}

        {/* 2. Built-in Platform Voice Details */}
        {mode === "platform" && entitlement && (
          <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Neural Voice (Microsoft neural voices, incl. Urdu)</span>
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
                    {entitlement.charsUsed.toLocaleString()} / {entitlement.charLimit > 0 ? entitlement.charLimit.toLocaleString() : "unlimited"} chars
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

        {/* 4. Language, voices & speed */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="font-medium">Jarvis listens in</label>
            <Select value={listenLang} onChange={(e) => setListenLang(e.target.value)} className="w-full">
              {LISTEN_LANGUAGES.map((l) => (
                <option key={l.lang} value={l.lang}>
                  {l.label}
                </option>
              ))}
            </Select>
            <p className="text-[10px] text-muted-foreground">Jarvis replies in the language you speak or type.</p>
          </div>
          {mode !== "off" && (
            <div className="space-y-1">
              <label className="font-medium">Jarvis voice</label>
              <Select
                value={voiceId}
                onChange={(e) => {
                  setVoiceId(e.target.value);
                  // Keep the Urdu fallback the same gender so the voice feels the same in every language.
                  setUrduVoiceId(matchingUrduVoice(findVoice(e.target.value)));
                }}
                className="w-full"
              >
                {VOICE_GROUPS.map((g) => (
                  <optgroup key={g} label={g}>
                    {JARVIS_VOICES.filter((v) => v.language === g).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} · {v.gender}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
              <p className="text-[10px] text-muted-foreground">
                {mainReadsUrdu
                  ? "This one voice speaks English, Roman Urdu and Urdu, so Jarvis always sounds the same."
                  : "English voices can't read Urdu script. For one voice in English and Urdu, pick an Urdu or Multilingual voice."}
              </p>
            </div>
          )}
          {mode !== "off" && !mainReadsUrdu && (
            <div className="space-y-1">
              <label className="font-medium">Voice for Urdu script</label>
              <Select value={urduVoiceId} onChange={(e) => setUrduVoiceId(e.target.value)} className="w-full" disabled={!autoLanguage}>
                {JARVIS_VOICES.filter((v) => v.lang.startsWith("ur")).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label} · {v.gender}
                  </option>
                ))}
              </Select>
              <p className="text-[10px] text-muted-foreground">Only used when a reply is written in Urdu script. Same gender as the main voice is used.</p>
            </div>
          )}
          {mode !== "off" && (
            <div className="space-y-1">
              <div className="flex justify-between">
                <label className="font-medium">Speech speed</label>
                <span className="font-mono font-semibold">{speed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={1.3}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full accent-primary mt-2"
              />
            </div>
          )}
        </div>
        {mode !== "off" && (
          <div className="space-y-1.5 rounded-xl border border-border bg-muted/20 p-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={autoLanguage} onChange={(e) => setAutoLanguage(e.target.checked)} />
              <span>Use another voice only when the main voice can&apos;t read the reply&apos;s script (Urdu, Hindi, Arabic…)</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={autoSpeak} onChange={(e) => setAutoSpeak(e.target.checked)} />
              <span>Read every reply aloud automatically</span>
            </label>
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
