"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Send,
  ArrowRight,
  Bot,
  ShieldCheck,
  BarChart3,
  HelpCircle,
  AlertTriangle,
  MessageSquareMore,
  Activity,
  Volume2,
  VolumeX,
  Settings,
  Mic,
  MicOff,
  Square,
  Zap,
  Terminal,
  CheckCircle2,
  XCircle,
  Radio,
  Cpu,
  Play,
  Pause,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { useWorkspaceStore } from "@/lib/store";
import {
  JarvisVoiceSettingsModal,
  playJarvisSpeech,
  setJarvisAudioListener,
  stopJarvisSpeech,
  type VoiceEntitlementState,
} from "@/components/jarvis/voice-settings-modal";
import { JarvisOrb, type JarvisCoreState } from "@/components/jarvis/jarvis-orb";
import { Badge, Button } from "@/components/ui/primitives";
import { formatCurrency, formatRelativeTime, formatTokens } from "@/lib/utils";
import type { JarvisExecutedAction } from "@/lib/server/jarvis";

interface RichJarvisMessage {
  id: string;
  sender: "user" | "jarvis";
  text: string;
  spokenReply?: string;
  timestamp: string;
  actionLink?: { label: string; href: string };
  executedActions?: JarvisExecutedAction[];
  telemetry?: {
    provider: string;
    model: string;
    runtimeMs: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  };
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const EXECUTIVE_PROTOCOLS = [
  { label: "Executive Briefing", command: "Give me a full executive briefing", icon: Radio },
  { label: "Diagnose Stuck Agents", command: "Which agents are stuck right now and why?", icon: AlertTriangle },
  { label: "Pause Stuck Fleet", command: "Pause all stuck agents", icon: Pause },
  { label: "Audit Token Burn", command: "How is our token budget and API spend today?", icon: BarChart3 },
  { label: "Review Red Approvals", command: "Summarize pending approvals and Red 2FA items", icon: ShieldCheck },
  { label: "HR Coaching Scan", command: "Who needs training?", icon: Cpu },
];

export default function JarvisPage() {
  const company = useWorkspaceStore((s) => s.company);
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const approvals = useWorkspaceStore((s) => s.approvals);
  const questions = useWorkspaceStore((s) => s.questions);
  const alerts = useWorkspaceStore((s) => s.alerts);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);
  const hydratedFromServer = useWorkspaceStore((s) => s.hydratedFromServer);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [messages, setMessages] = useState<RichJarvisMessage[]>([]);
  const messagesRef = useRef<RichJarvisMessage[]>([]);
  messagesRef.current = messages;

  const [input, setInput] = useState("");
  const [suggestedFollowups, setSuggestedFollowups] = useState<string[]>([
    "Give me a full executive briefing",
    "Which agents are stuck right now and why?",
    "How is our token budget and API spend today?",
  ]);
  const [coreState, setCoreState] = useState<JarvisCoreState>("idle");
  const [audioLevel, setAudioLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [micSupported, setMicSupported] = useState(true);
  const [handsFree, setHandsFree] = useState(false);
  const [speechLang, setSpeechLang] = useState("en-US");
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceEntitlementState | null>(null);
  const [recentTools, setRecentTools] = useState<JarvisExecutedAction[]>([]);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;

  // Load workspace voice entitlement + preferences
  useEffect(() => {
    void fetch("/api/jarvis/voice")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setVoiceState(d as VoiceEntitlementState);
      })
      .catch(() => {});

    if (typeof window !== "undefined") {
      const w = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      };
      const hasSpeechApi = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
      const hasMediaRecorder = Boolean(
        window.isSecureContext &&
          typeof navigator.mediaDevices?.getUserMedia === "function" &&
          typeof MediaRecorder !== "undefined"
      );
      setMicSupported(hasSpeechApi || hasMediaRecorder);
    }

    return () => {
      stopJarvisSpeech();
      recognitionRef.current?.abort();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  // Scroll transcript on new messages
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, coreState]);

  // ── Real audio level metering (Web Audio AnalyserNode) ──
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterCleanupRef = useRef<(() => void) | null>(null);
  const meterKindRef = useRef<"mic" | "speech" | null>(null);

  const getAudioCtx = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      try {
        audioCtxRef.current = new Ctx();
      } catch {
        return null;
      }
    }
    if (audioCtxRef.current.state === "suspended") void audioCtxRef.current.resume().catch(() => {});
    return audioCtxRef.current;
  }, []);

  const stopMeter = useCallback(() => {
    meterCleanupRef.current?.();
    meterCleanupRef.current = null;
    meterKindRef.current = null;
  }, []);

  /** Connects a source to a fresh AnalyserNode and publishes its RMS level (0..1) to the orb. */
  const startMeter = useCallback(
    (kind: "mic" | "speech", connect: (ctx: AudioContext, analyser: AnalyserNode) => (() => void) | null) => {
      stopMeter();
      const ctx = getAudioCtx();
      if (!ctx) return;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      let disconnect: (() => void) | null = null;
      try {
        disconnect = connect(ctx, analyser);
      } catch {
        disconnect = null;
      }
      if (!disconnect) return;
      const buf = new Uint8Array(analyser.fftSize);
      let raf = 0;
      let last = 0;
      const tick = (t: number) => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        if (t - last > 60) {
          last = t;
          setAudioLevel(Math.min(1, rms * 3.5));
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      meterKindRef.current = kind;
      const detach = disconnect;
      meterCleanupRef.current = () => {
        cancelAnimationFrame(raf);
        try {
          detach();
        } catch {}
        setAudioLevel(0);
      };
    },
    [getAudioCtx, stopMeter]
  );

  const meterMicStream = useCallback(
    (stream: MediaStream, stopTracksOnDetach: boolean) => {
      startMeter("mic", (ctx, analyser) => {
        const src = ctx.createMediaStreamSource(stream);
        src.connect(analyser);
        return () => {
          src.disconnect();
          analyser.disconnect();
          if (stopTracksOnDetach) stream.getTracks().forEach((tr) => tr.stop());
        };
      });
    },
    [startMeter]
  );

  // Meter Jarvis speech output: route each <audio> element through an analyser (only when the
  // AudioContext is running, otherwise routing would silence playback).
  useEffect(() => {
    setJarvisAudioListener((el) => {
      const ctx = getAudioCtx();
      if (!ctx || ctx.state !== "running") return;
      startMeter("speech", (c, analyser) => {
        const src = c.createMediaElementSource(el);
        src.connect(analyser);
        analyser.connect(c.destination);
        return () => {
          src.disconnect();
          analyser.disconnect();
        };
      });
    });
    return () => {
      setJarvisAudioListener(null);
      stopMeter();
      void audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
    };
  }, [getAudioCtx, startMeter, stopMeter]);

  // Stop meters when their phase ends; without a live meter, derive a steady level from state.
  useEffect(() => {
    if (meterKindRef.current === "mic" && coreState !== "listening") stopMeter();
    if (meterKindRef.current === "speech" && coreState !== "speaking") stopMeter();
    if (!meterCleanupRef.current) {
      setAudioLevel(coreState === "speaking" ? 0.55 : coreState === "listening" ? 0.35 : coreState === "thinking" ? 0.25 : 0);
    }
  }, [coreState, stopMeter]);

  const speakText = useCallback(
    async (text: string, autoRelisten = false) => {
      if (!voiceState || voiceState.prefs.mode === "off") {
        setCoreState("idle");
        return;
      }
      setCoreState("speaking");
      await playJarvisSpeech(text, voiceState.prefs);
      setCoreState("idle");
      if (autoRelisten && handsFreeRef.current) {
        // Brief pause before re-opening mic in hands-free mode
        setTimeout(() => {
          startListeningRef.current?.();
        }, 450);
      }
    },
    [voiceState]
  );

  const sendCommand = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;

      stopJarvisSpeech();
      getAudioCtx();
      setInput("");
      setInterimTranscript("");

      const userMsg: RichJarvisMessage = {
        id: `u-${Date.now()}`,
        sender: "user",
        text: clean,
        timestamp: new Date().toISOString(),
      };
      const history = messagesRef.current
        .slice(-20)
        .map((m) => ({ role: m.sender === "user" ? ("user" as const) : ("assistant" as const), content: m.text }));
      setMessages((prev) => [...prev, userMsg]);
      setCoreState("thinking");

      try {
        const res = await fetch("/api/jarvis/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: clean, history }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Jarvis request failed");
        }

        const actions: JarvisExecutedAction[] = data.executedActions ?? [];
        if (actions.length > 0) {
          setRecentTools((prev) => [...actions, ...prev].slice(0, 8));
          // Re-hydrate live store so paused/resumed agents or new tasks reflect immediately
          void refreshWorkspaceLive();
        }
        if (Array.isArray(data.suggestedFollowups) && data.suggestedFollowups.length > 0) {
          setSuggestedFollowups(data.suggestedFollowups);
        }

        const jarvisMsg: RichJarvisMessage = {
          id: `j-${Date.now()}`,
          sender: "jarvis",
          text: data.reply,
          spokenReply: data.spokenReply,
          timestamp: new Date().toISOString(),
          actionLink: data.actionLink,
          executedActions: actions,
          telemetry: data.telemetry,
        };
        setMessages((prev) => [...prev, jarvisMsg]);

        if (voiceState && voiceState.prefs.mode !== "off") {
          await speakText(data.spokenReply || data.reply.slice(0, 200), true);
        } else {
          setCoreState("idle");
        }
      } catch (err) {
        setCoreState("idle");
        pushToast({
          title: "Jarvis kernel error",
          description: (err as Error).message,
          variant: "destructive",
        });
      }
    },
    [getAudioCtx, refreshWorkspaceLive, pushToast, speakText, voiceState]
  );

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {}
    recognitionRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    setInterimTranscript("");
    setCoreState((prev) => (prev === "listening" ? "idle" : prev));
  }, []);

  const startListening = useCallback(() => {
    if (typeof window === "undefined") return;
    // Create/resume the AudioContext inside the user gesture so later metering/playback is allowed.
    getAudioCtx();

    // 1. Check Secure Context first (HTTP LAN IPs like http://192.168.x.x:3000 block mic on mobile)
    if (!window.isSecureContext) {
      pushToast({
        title: "HTTPS Required for Phone Microphone",
        description:
          "Mobile browsers block the mic on http://192.168.x.x. Run with HTTPS (or tap the input below and use your phone keyboard's 🎙️ dictation key).",
        variant: "warning",
      });
      inputRef.current?.focus();
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;

    // 2. Fallback to MediaRecorder -> /api/jarvis/transcribe on browsers without SpeechRecognition (e.g. Chrome on iOS over HTTPS)
    if (!SpeechRec) {
      if (typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined") {
        stopJarvisSpeech();
        navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((stream) => {
            const recorder = new MediaRecorder(stream);
            audioChunksRef.current = [];
            recorder.ondataavailable = (ev) => {
              if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
            };
            recorder.onstop = async () => {
              stream.getTracks().forEach((t) => t.stop());
              mediaRecorderRef.current = null;
              const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
              if (blob.size < 500) {
                setCoreState("idle");
                return;
              }
              setCoreState("thinking");
              setInterimTranscript("Transcribing audio...");
              try {
                const fd = new FormData();
                fd.append("audio", blob, "command.webm");
                const res = await fetch("/api/jarvis/transcribe", { method: "POST", body: fd });
                const data = (await res.json()) as { transcript?: string; error?: string };
                setInterimTranscript("");
                if (res.ok && data.transcript) {
                  void sendCommand(data.transcript);
                } else {
                  setCoreState("idle");
                  pushToast({
                    title: "Voice Transcription",
                    description: data.error || "Could not transcribe audio.",
                    variant: "warning",
                  });
                }
              } catch {
                setCoreState("idle");
                setInterimTranscript("");
              }
            };
            mediaRecorderRef.current = recorder;
            recorder.start();
            meterMicStream(stream, false);
            setCoreState("listening");
            setInterimTranscript("Recording voice... tap Stop Mic when finished");
          })
          .catch(() => {
            setCoreState("idle");
            pushToast({
              title: "Microphone Permission Denied",
              description: "Allow microphone access in your browser settings to speak to Jarvis.",
              variant: "warning",
            });
          });
        return;
      }

      pushToast({
        title: "Use Safari on iPhone or Keyboard 🎙️",
        description:
          "Chrome on iPhone restricts Web Speech API. Open this link in iPhone Safari over HTTPS, or tap the input box and use the iPhone keyboard mic.",
        variant: "warning",
      });
      inputRef.current?.focus();
      return;
    }

    stopJarvisSpeech();
    try {
      recognitionRef.current?.abort();
    } catch {}

    const recognition = new SpeechRec();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = speechLang;

    let finalSpoken = "";

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalSpoken += chunk;
        } else {
          interim += chunk;
        }
      }
      setInterimTranscript((finalSpoken + " " + interim).trim());
    };

    recognition.onerror = (event) => {
      recognitionRef.current = null;
      setCoreState("idle");
      setInterimTranscript("");
      if (event.error !== "no-speech" && event.error !== "aborted") {
        pushToast({
          title: "Voice recognition error",
          description: event.error === "not-allowed" ? "Please allow microphone access in your browser." : event.error,
          variant: "warning",
        });
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      const transcript = finalSpoken.trim();
      setInterimTranscript("");
      if (transcript) {
        void sendCommand(transcript);
      } else {
        setCoreState((prev) => (prev === "listening" ? "idle" : prev));
      }
    };

    recognitionRef.current = recognition;
    setCoreState("listening");
    setInterimTranscript("");
    try {
      recognition.start();
    } catch {
      setCoreState("idle");
      return;
    }
    // SpeechRecognition exposes no audio stream, so open a parallel mic stream just for the level meter.
    if (typeof navigator.mediaDevices?.getUserMedia === "function") {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (recognitionRef.current !== recognition) {
            stream.getTracks().forEach((tr) => tr.stop());
            return;
          }
          meterMicStream(stream, true);
        })
        .catch(() => {});
    }
  }, [getAudioCtx, meterMicStream, pushToast, sendCommand, speechLang]);

  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;

  const handleOrbClick = () => {
    if (coreState === "listening") {
      stopListening();
    } else if (coreState === "speaking") {
      stopJarvisSpeech();
      setCoreState("idle");
    } else if (coreState === "idle") {
      startListening();
    }
  };

  const toggleQuickVoiceMode = async () => {
    if (!voiceState) return;
    const nextMode = voiceState.prefs.mode === "off" ? (voiceState.entitled ? "platform" : "byok") : "off";
    const nextPrefs = { ...voiceState.prefs, mode: nextMode as "off" | "platform" | "byok" };
    const res = await fetch("/api/jarvis/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefs: nextPrefs }),
    });
    if (res.ok) {
      const updated = (await res.json()) as VoiceEntitlementState;
      setVoiceState(updated);
      if (nextMode === "off") stopJarvisSpeech();
    }
  };

  const workingCount = agents.filter((a) => a.status === "working").length;
  const stuckAgents = agents.filter((a) => a.status === "stuck");
  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const redApprovals = pendingApprovals.filter((a) => a.risk === "red").length;
  const openQuestions = questions.filter((q) => q.status === "open");
  const activeAlerts = alerts.filter((a) => !a.resolved);
  // Only show today's spend when every agent's cost is reported by the server.
  const todayCost =
    agents.length > 0 && agents.every((a) => a.costTodayUsd !== null)
      ? agents.reduce((sum, a) => sum + (a.costTodayUsd ?? 0), 0)
      : null;
  const todayTokenPct = Math.min(100, Math.round((company.todayTokens / Math.max(1, company.todayTokenLimit)) * 100));

  return (
    <div className="relative overflow-hidden rounded-3xl border border-cyan-500/20 bg-[#050a16] text-slate-100 shadow-[0_0_80px_rgba(6,182,212,0.12)] animate-fade-in">
      {/* Subtle Futuristic HUD Grid & Radial Reactor Glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.18]"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(34,211,238,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.16) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
        }}
      />
      <div className="pointer-events-none absolute -top-28 left-1/3 h-80 w-80 rounded-full bg-cyan-500/15 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-24 right-1/4 h-72 w-72 rounded-full bg-indigo-600/15 blur-[120px]" />

      <div className="relative z-10 p-4 sm:p-6 space-y-5">
        {/* ── TOP HUD COMMAND BAR ── */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-500/20 pb-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-cyan-400/40 bg-cyan-500/10 shadow-[0_0_24px_rgba(34,211,238,0.3)]">
              <Sparkles className="h-5 w-5 text-cyan-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-mono text-lg sm:text-xl font-bold tracking-wider text-cyan-50">
                  J.A.R.V.I.S. <span className="text-cyan-400">//</span> EXECUTIVE AI CORE
                </h1>
                {hydratedFromServer ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    WORKSPACE SYNCED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                    LOADING WORKSPACE
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Autonomous CEO Agent for <span className="text-cyan-200 font-medium">{company.name}</span> · Two-Way Voice · Real Tool Execution
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Speech Recognition Language */}
            <select
              value={speechLang}
              onChange={(e) => setSpeechLang(e.target.value)}
              aria-label="Voice Input Language"
              className="h-8 rounded-lg border border-cyan-500/25 bg-[#0b1326] px-2.5 font-mono text-[11px] text-cyan-200 focus:border-cyan-400 focus:outline-none"
            >
              <option value="en-US">Mic: English (US)</option>
              <option value="en-GB">Mic: English (UK)</option>
              <option value="en-PK">Mic: English (PK)</option>
              <option value="ur-PK">Mic: Urdu (PK)</option>
            </select>

            {/* Hands-Free Loop Toggle */}
            <button
              type="button"
              onClick={() => setHandsFree((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[11px] transition-all ${
                handsFree
                  ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.25)]"
                  : "border-cyan-500/25 bg-[#0b1326] text-slate-300 hover:border-cyan-400/50"
              }`}
              title="Automatically re-open mic after Jarvis finishes speaking"
            >
              <Radio className="h-3.5 w-3.5" />
              Hands-Free: {handsFree ? "ON" : "OFF"}
            </button>

            {/* Voice Output Quick Toggle */}
            <button
              type="button"
              onClick={() => void toggleQuickVoiceMode()}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 font-mono text-[11px] font-medium transition-all ${
                voiceState?.prefs.mode && voiceState.prefs.mode !== "off"
                  ? "border-cyan-400/50 bg-cyan-500/20 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.25)]"
                  : "border-slate-700 bg-[#0b1326] text-slate-400 hover:text-slate-200"
              }`}
            >
              {voiceState?.prefs.mode && voiceState.prefs.mode !== "off" ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
                  Voice: {voiceState.prefs.mode === "platform" ? "Neural" : voiceState.prefs.provider}
                </>
              ) : (
                <>
                  <VolumeX className="h-3.5 w-3.5" /> Text Only
                </>
              )}
            </button>

            {/* Voice Settings Modal */}
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-[#0b1326] px-2.5 font-mono text-[11px] text-cyan-200 hover:border-cyan-400/60 hover:bg-cyan-500/10 transition-colors"
            >
              <Settings className="h-3.5 w-3.5" /> Voice Config
            </button>

            <Link
              href="/app/discord"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-2.5 font-mono text-[11px] text-indigo-200 hover:bg-indigo-500/25 transition-colors"
            >
              <MessageSquareMore className="h-3.5 w-3.5" />
              {company.discordConnected ? company.discordServer || "Discord" : "Link Discord"}
            </Link>
          </div>
        </div>

        {/* ── 3-COLUMN HOLOGRAPHIC COMMAND DECK ── */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* ── LEFT COLUMN: ARC REACTOR CORE + PROTOCOLS + FLEET RADAR ── */}
          <div className="xl:col-span-3 space-y-4">
            {/* Arc Reactor Orb Card */}
            <div className="rounded-2xl border border-cyan-500/25 bg-[#081022]/90 p-4 backdrop-blur-md">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-widest text-cyan-400/80">
                <span>Neural Voice Core</span>
                <span>{micSupported ? "MIC READY" : "TEXT MODE"}</span>
              </div>

              <JarvisOrb
                state={coreState}
                audioLevel={audioLevel}
                onClick={handleOrbClick}
                micSupported={micSupported}
              />

              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleOrbClick}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 font-mono text-[11px] font-semibold transition-all ${
                    coreState === "listening"
                      ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                      : coreState === "speaking"
                      ? "border-rose-400/50 bg-rose-500/20 text-rose-200"
                      : "border-cyan-400/40 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25"
                  }`}
                >
                  {coreState === "listening" ? (
                    <>
                      <Square className="h-3 w-3 fill-current" /> Stop Mic
                    </>
                  ) : coreState === "speaking" ? (
                    <>
                      <Square className="h-3 w-3 fill-current" /> Mute Now
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" /> Speak
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void sendCommand("Give me a full executive briefing")}
                  disabled={coreState === "thinking"}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3 py-2 font-mono text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 transition-colors disabled:opacity-50"
                >
                  <Zap className="h-3.5 w-3.5" /> Briefing
                </button>
              </div>
            </div>

            {/* Executive Protocols */}
            <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/85 p-4 backdrop-blur-md space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
                  Executive Protocols
                </span>
                <Terminal className="h-3.5 w-3.5 text-cyan-400/70" />
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {EXECUTIVE_PROTOCOLS.map((proto) => {
                  const Icon = proto.icon;
                  return (
                    <button
                      key={proto.label}
                      type="button"
                      onClick={() => void sendCommand(proto.command)}
                      disabled={coreState === "thinking"}
                      className="flex items-center justify-between rounded-xl border border-cyan-500/15 bg-[#0c162d]/80 px-3 py-2 text-left text-xs text-slate-200 hover:border-cyan-400/50 hover:bg-cyan-500/10 transition-all disabled:opacity-50"
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <Icon className="h-3.5 w-3.5 text-cyan-400" />
                        {proto.label}
                      </span>
                      <ArrowRight className="h-3 w-3 text-cyan-500/70" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Fleet Radar */}
            <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/85 p-4 backdrop-blur-md space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
                  Fleet Radar ({workingCount}/{agents.length})
                </span>
                <Link href="/app/agents" className="font-mono text-[10px] text-cyan-300 hover:underline">
                  ALL →
                </Link>
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {agents.slice(0, 6).map((ag) => (
                  <div
                    key={ag.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#0b1428] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          ag.status === "working"
                            ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                            : ag.status === "stuck"
                            ? "bg-rose-500 animate-pulse shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                            : "bg-slate-500"
                        }`}
                      />
                      <span className="truncate font-medium text-slate-200">{ag.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void sendCommand(
                          ag.status === "stopped" ? `Resume ${ag.name}` : `Pause ${ag.name}`
                        )
                      }
                      className="shrink-0 rounded-md border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300 hover:bg-cyan-500/25"
                      title={ag.status === "stopped" ? `Resume ${ag.name}` : `Pause ${ag.name}`}
                    >
                      {ag.status === "stopped" ? (
                        <span className="inline-flex items-center gap-0.5">
                          <Play className="h-2.5 w-2.5" /> WAKE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-0.5">
                          <Pause className="h-2.5 w-2.5" /> PAUSE
                        </span>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ── CENTER COLUMN: J.A.R.V.I.S. NEURAL TERMINAL & VOICE COMMAND DOCK ── */}
          <div className="xl:col-span-6 flex flex-col rounded-2xl border border-cyan-500/25 bg-[#081022]/90 backdrop-blur-md min-h-[640px] max-h-[780px] overflow-hidden">
            {/* Terminal Header */}
            <div className="flex items-center justify-between border-b border-cyan-500/20 bg-[#0b152c]/80 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse" />
                <span className="font-mono text-xs font-semibold tracking-wider text-cyan-100">
                  NEURAL COMMAND TRANSCRIPT
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-md border border-cyan-500/20 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                  TOOL-EXECUTION ENABLED
                </span>
                <button
                  type="button"
                  onClick={() => void refreshWorkspaceLive()}
                  className="rounded-md p-1 text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"
                  title="Refresh workspace data"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Conversation Stream */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {messages.length === 0 && coreState !== "thinking" && (
                <div className="flex h-full flex-col items-center justify-center gap-2 py-16 text-center">
                  <Sparkles className="h-6 w-6 text-cyan-400/70" />
                  <p className="font-mono text-xs text-cyan-100">No messages yet.</p>
                  <p className="max-w-xs text-[11px] text-slate-400">
                    Type a directive below, tap the core to speak, or pick an Executive Protocol. Jarvis answers from your live workspace data.
                  </p>
                </div>
              )}
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed space-y-2 ${
                      msg.sender === "user"
                        ? "border border-cyan-400/40 bg-gradient-to-br from-cyan-600/35 to-blue-700/35 text-cyan-50 shadow-[0_0_24px_rgba(34,211,238,0.12)]"
                        : "border border-cyan-500/20 bg-[#0c1730]/95 text-slate-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 font-mono text-[10px]">
                      <span
                        className={`font-bold tracking-wider ${
                          msg.sender === "user" ? "text-cyan-200" : "text-cyan-400"
                        }`}
                      >
                        {msg.sender === "user" ? "COMMANDER (YOU)" : "J.A.R.V.I.S. // CEO"}
                      </span>
                      <div className="flex items-center gap-2 text-slate-400">
                        {msg.sender === "jarvis" && (
                          <button
                            type="button"
                            onClick={() => void speakText(msg.spokenReply || msg.text.slice(0, 200), false)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-cyan-300 hover:bg-cyan-500/15"
                            title="Replay Jarvis voice"
                          >
                            <Volume2 className="h-3 w-3" /> Speak
                          </button>
                        )}
                        <span>{formatRelativeTime(msg.timestamp)}</span>
                      </div>
                    </div>

                    {/* Executed Tool Action Pills */}
                    {msg.executedActions && msg.executedActions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {msg.executedActions.map((act, i) => (
                          <div
                            key={`${msg.id}-act-${i}`}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[10px] ${
                              act.status === "success"
                                ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
                                : act.status === "blocked"
                                ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
                                : "border-cyan-400/30 bg-cyan-500/10 text-cyan-200"
                            }`}
                          >
                            {act.status === "success" ? (
                              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                            ) : act.status === "blocked" ? (
                              <XCircle className="h-3 w-3 text-rose-400" />
                            ) : (
                              <Terminal className="h-3 w-3 text-cyan-400" />
                            )}
                            <span className="font-semibold">{act.label}</span>
                            <span className="opacity-70">· {act.detail}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-100">
                      {msg.text}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {msg.actionLink ? (
                        <Link
                          href={msg.actionLink.href}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 hover:underline"
                        >
                          {msg.actionLink.label} <ArrowRight className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span />
                      )}

                      {msg.telemetry && (
                        <span className="font-mono text-[9px] text-slate-500">
                          {msg.telemetry.model} · {msg.telemetry.runtimeMs}ms ·{" "}
                          {msg.telemetry.inputTokens + msg.telemetry.outputTokens} tok
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {coreState === "thinking" && (
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 font-mono text-xs text-amber-200">
                    <Cpu className="h-4 w-4 animate-spin text-amber-400" />
                    Processing directive...
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </div>

            {/* Bottom Voice & Command Dock */}
            <div className="border-t border-cyan-500/20 bg-[#070e1e] p-3.5 space-y-2.5">
              {/* Live Voice Interim Transcript Bar */}
              {(coreState === "listening" || interimTranscript) && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 animate-ping" />
                    <span className="truncate font-mono">
                      {interimTranscript || "Listening... speak your command to Jarvis"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={stopListening}
                    className="shrink-0 font-mono text-[10px] font-semibold text-emerald-300 hover:underline"
                  >
                    STOP
                  </button>
                </div>
              )}

              {/* Dynamic Suggested Follow-ups */}
              <div className="flex flex-wrap gap-1.5">
                {suggestedFollowups.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => void sendCommand(chip)}
                    disabled={coreState === "thinking"}
                    className="rounded-full border border-cyan-500/25 bg-[#0c1730] px-3 py-1 text-[11px] text-cyan-200/90 hover:border-cyan-400/60 hover:bg-cyan-500/15 transition-colors disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>

              {/* Command Form with Big Glowing Mic Button */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendCommand(input);
                }}
                className="flex items-center gap-2"
              >
                <button
                  type="button"
                  onClick={handleOrbClick}
                  title={coreState === "listening" ? "Stop listening" : "Speak to Jarvis"}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all ${
                    coreState === "listening"
                      ? "border-emerald-400 bg-emerald-500/25 text-emerald-200 shadow-[0_0_24px_rgba(16,185,129,0.5)] animate-pulse"
                      : "border-cyan-400/40 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 hover:shadow-[0_0_18px_rgba(34,211,238,0.35)]"
                  }`}
                >
                  {coreState === "listening" ? (
                    <MicOff className="h-5 w-5" />
                  ) : (
                    <Mic className="h-5 w-5" />
                  )}
                </button>

                <input
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder='Speak or type a directive, e.g. "Pause all stuck agents" or "Executive briefing"...'
                  aria-label="Ask Jarvis CEO"
                  className="h-11 flex-1 rounded-xl border border-cyan-500/25 bg-[#0c162d] px-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40"
                />

                <Button
                  type="submit"
                  disabled={coreState === "thinking" || !input.trim()}
                  className="h-11 rounded-xl bg-cyan-500 px-4 font-mono text-xs font-bold text-slate-950 hover:bg-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.35)]"
                >
                  <Send className="h-4 w-4" /> SEND
                </Button>
              </form>
            </div>
          </div>

          {/* ── RIGHT COLUMN: LIVE TACTICAL HUD TELEMETRY ── */}
          <div className="xl:col-span-3 space-y-4">
            {/* 2x2 Neon KPI Matrix */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/90 p-3.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>FLEET</span>
                  <Bot className="h-3.5 w-3.5 text-cyan-400" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold text-cyan-50">
                  {workingCount}
                  <span className="text-xs text-slate-500">/{agents.length}</span>
                </p>
                <p className="mt-0.5 text-[10px] text-slate-400">
                  {stuckAgents.length} stuck · {departments.length} depts
                </p>
              </div>

              <div className="rounded-2xl border border-rose-500/25 bg-[#081022]/90 p-3.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>APPROVALS</span>
                  <ShieldCheck className="h-3.5 w-3.5 text-rose-400" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold text-rose-100">{pendingApprovals.length}</p>
                <p className="mt-0.5 text-[10px] text-rose-400">{redApprovals} Red 2FA</p>
              </div>

              <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/90 p-3.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>AI SPEND</span>
                  <BarChart3 className="h-3.5 w-3.5 text-sky-400" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold text-sky-100">{formatCurrency(todayCost)}</p>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-500"
                    style={{ width: `${todayTokenPct}%` }}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-amber-500/20 bg-[#081022]/90 p-3.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>QUESTIONS</span>
                  <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                </div>
                <p className="mt-1 font-mono text-xl font-bold text-amber-100">{openQuestions.length}</p>
                <p className="mt-0.5 text-[10px] text-slate-400">
                  {formatTokens(company.todayTokens)} tok
                </p>
              </div>
            </div>

            {/* Priority Approvals Feed */}
            <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/85 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-rose-300 flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-rose-400" /> Priority Approvals
                </span>
                <Link href="/app/approvals" className="font-mono text-[10px] text-cyan-300 hover:underline">
                  OPEN →
                </Link>
              </div>
              <div className="space-y-1.5 text-xs">
                {pendingApprovals.slice(0, 4).map((ap) => (
                  <Link
                    key={ap.id}
                    href="/app/approvals"
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-[#0b1428] px-3 py-2 hover:border-cyan-500/40 transition-colors"
                  >
                    <span className="truncate font-medium text-slate-200">{ap.title}</span>
                    <Badge variant={ap.risk}>{ap.risk}</Badge>
                  </Link>
                ))}
                {pendingApprovals.length === 0 && (
                  <p className="text-[11px] text-slate-400">All approvals cleared.</p>
                )}
              </div>
            </div>

            {/* Stuck Agents & Active Alerts */}
            <div className="rounded-2xl border border-amber-500/20 bg-[#081022]/85 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Tactical Alerts
                </span>
                <Link href="/app/alerts" className="font-mono text-[10px] text-cyan-300 hover:underline">
                  ALL →
                </Link>
              </div>
              <div className="space-y-2 text-xs">
                {stuckAgents.map((ag) => (
                  <div
                    key={ag.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-rose-200">{ag.name}</p>
                      <p className="truncate text-[10px] text-rose-300/80">{ag.role} · Stuck</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void sendCommand(`Pause ${ag.name}`)}
                      className="shrink-0 rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-1 font-mono text-[10px] font-semibold text-rose-100 hover:bg-rose-500/35"
                    >
                      PAUSE
                    </button>
                  </div>
                ))}
                {activeAlerts.slice(0, 2).map((al) => (
                  <div
                    key={al.id}
                    className="rounded-xl border border-slate-800 bg-[#0b1428] px-3 py-2"
                  >
                    <p className="font-medium text-slate-200 line-clamp-1">{al.title}</p>
                    <p className="text-[10px] text-slate-400 line-clamp-1">{al.description}</p>
                  </div>
                ))}
                {stuckAgents.length === 0 && activeAlerts.length === 0 && (
                  <p className="text-[11px] text-emerald-300 flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5" /> Zero active incidents.
                  </p>
                )}
              </div>
            </div>

            {/* Live Jarvis Action Log */}
            {recentTools.length > 0 && (
              <div className="rounded-2xl border border-cyan-500/20 bg-[#081022]/85 p-4 space-y-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-cyan-400">
                  Recent Tool Executions
                </span>
                <div className="space-y-1.5">
                  {recentTools.slice(0, 4).map((t, i) => (
                    <div
                      key={i}
                      className="rounded-lg border border-cyan-500/15 bg-[#0b1428] px-2.5 py-1.5 font-mono text-[10px]"
                    >
                      <p className="text-cyan-200 font-semibold">{t.label}</p>
                      <p className="text-slate-400 truncate">{t.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <JarvisVoiceSettingsModal
        open={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        entitlement={voiceState}
        onUpdated={(next) => setVoiceState(next)}
      />
    </div>
  );
}
