"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowDown,
  ArrowRight,
  AudioLines,
  BarChart3,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  Eraser,
  FileText,
  HelpCircle,
  ImageIcon,
  Loader2,
  MessageSquareMore,
  Mic,
  MoreVertical,
  Paperclip,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Badge, Button } from "@/components/ui/primitives";
import { LISTEN_LANGUAGES } from "@/lib/voice-catalog";
import { useWorkspaceStore } from "@/lib/store";
import {
  JarvisVoiceSettingsModal,
  createJarvisSpeechStream,
  playJarvisSpeech,
  stopJarvisSpeech,
  unlockJarvisAudio,
  type VoiceEntitlementState,
} from "@/components/jarvis/voice-settings-modal";
import { JarvisOrb, type JarvisCoreState } from "@/components/jarvis/jarvis-orb";
import { useJarvisVoiceInput } from "@/components/jarvis/use-jarvis-voice-input";
import { PROTOCOL_ICON_MAP } from "@/components/jarvis/protocol-icons";
import type { JarvisProtocol } from "@/lib/jarvis-protocols";
import { formatCurrency, formatRelativeTime, formatTokens } from "@/lib/utils";
import type { JarvisExecutedAction } from "@/lib/server/jarvis";

interface JarvisAttachmentRef {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "pdf" | "text" | "document";
  sizeBytes: number;
}

interface PendingAttachment {
  localId: string;
  name: string;
  kind: "image" | "pdf" | "text" | "document" | "unknown";
  previewUrl?: string;
  status: "uploading" | "ready" | "error";
  error?: string;
  ref?: JarvisAttachmentRef;
}

interface RichJarvisMessage {
  id: string;
  sender: "user" | "jarvis";
  text: string;
  attachments?: JarvisAttachmentRef[];
  spokenReply?: string;
  timestamp: string;
  actionLink?: { label: string; href: string };
  executedActions?: JarvisExecutedAction[];
  telemetry?: { provider: string; model: string; runtimeMs: number; inputTokens: number; outputTokens: number; costUsd: number };
  failed?: boolean;
  /** Reply still being written (streamed). */
  streaming?: boolean;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Meetings and agent conversations can take a few minutes; beyond this the request is treated as lost. */
const CHAT_TIMEOUT_MS = 5 * 60 * 1000;

/** Old saved replies link to /app/jarvis?tab=x; those pages now live at /app/jarvis/x. */
function normalizeHref(href: string): string {
  const m = href.match(/^\/app\/jarvis\?tab=(meetings|directives|comms)/);
  return m ? `/app/jarvis/${m[1]}` : href;
}

export default function JarvisPage() {
  const router = useRouter();
  const company = useWorkspaceStore((s) => s.company);
  const departments = useWorkspaceStore((s) => s.departments);
  const agents = useWorkspaceStore((s) => s.agents);
  const approvals = useWorkspaceStore((s) => s.approvals);
  const questions = useWorkspaceStore((s) => s.questions);
  const alerts = useWorkspaceStore((s) => s.alerts);
  const refreshWorkspaceLive = useWorkspaceStore((s) => s.refreshWorkspaceLive);
  const pushToast = useWorkspaceStore((s) => s.pushToast);

  const [messages, setMessages] = useState<RichJarvisMessage[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [handsFree, setHandsFree] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);
  const [liveStatus, setLiveStatus] = useState<string | null>(null);
  const [speechLang, setSpeechLang] = useState("en-US");
  const [voiceState, setVoiceState] = useState<VoiceEntitlementState | null>(null);
  const [protocols, setProtocols] = useState<JarvisProtocol[]>([]);
  const [memories, setMemories] = useState<{ id: string; content: string; source: string; createdAt: string }[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");

  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [protocolMenuOpen, setProtocolMenuOpen] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const busyRef = useRef(false);
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const voiceRef = useRef(voiceState);
  voiceRef.current = voiceState;
  const blockedNoticeRef = useRef(false);

  // ── Initial load: voice prefs, memory, protocols and the saved conversation ──
  useEffect(() => {
    void fetch("/api/jarvis/voice")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          const v = d as VoiceEntitlementState;
          setVoiceState(v);
          if (v.prefs.listenLang) setSpeechLang(v.prefs.listenLang);
        }
      })
      .catch(() => {});
    void fetch("/api/jarvis/memory")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.memories && setMemories(d.memories))
      .catch(() => {});
    void fetch("/api/jarvis/protocols")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.protocols && setProtocols(d.protocols))
      .catch(() => {});
    void fetch("/api/jarvis/history")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.messages && setMessages(d.messages as RichJarvisMessage[]))
      .catch(() => pushToast({ title: "Could not load your conversation", description: "Check your connection and refresh.", variant: "warning" }))
      .finally(() => setHistoryLoaded(true));
    return () => stopJarvisSpeech();
  }, [pushToast]);

  // ── Transcript scrolling: only the transcript box scrolls, and only if you're at the bottom ──
  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    stickToBottomRef.current = true;
    setShowJump(false);
  }, []);

  const onTranscriptScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickToBottomRef.current = atBottom;
    if (atBottom) setShowJump(false);
  }, []);

  const lastMessage = messages[messages.length - 1];
  useEffect(() => {
    if (!historyLoaded || !lastMessage) return;
    if (stickToBottomRef.current || lastMessage.sender === "user") {
      requestAnimationFrame(() => scrollToBottom(messages.length > 1));
    } else {
      setShowJump(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessage?.id, historyLoaded]);

  useEffect(() => {
    if (thinking && stickToBottomRef.current) requestAnimationFrame(() => scrollToBottom());
  }, [thinking, scrollToBottom]);

  // ── Speech output ──
  const voiceOn = Boolean(voiceState && voiceState.prefs.mode !== "off");

  /**
   * Voice prefs for speaking a reply, or null when replies are text only. In voice mode Jarvis
   * always speaks, even if voice replies are switched off for the chat.
   */
  const speechPrefs = useCallback(
    (force = false): VoiceEntitlementState["prefs"] | null => {
      const v = voiceRef.current;
      if (!v) return null;
      if (voiceModeRef.current) {
        return v.prefs.mode === "off" ? { ...v.prefs, mode: v.entitled ? "platform" : "browser" } : v.prefs;
      }
      if (v.prefs.mode === "off" || (!force && v.prefs.autoSpeak === false)) return null;
      return v.prefs;
    },
    []
  );

  const afterSpeech = useCallback(
    (result: { played: boolean; note?: string; blocked?: boolean }, relisten: boolean) => {
      if (result.blocked && !blockedNoticeRef.current) {
        blockedNoticeRef.current = true;
        pushToast({ title: "Sound was blocked", description: "Tap Speak on Jarvis's reply to hear it. After that, replies play automatically.", variant: "warning" });
      } else if (!result.played && result.note && result.note !== "stopped") {
        pushToast({ title: "Jarvis voice", description: result.note, variant: "warning" });
      }
      if (relisten && (handsFreeRef.current || voiceModeRef.current) && result.note !== "stopped" && !result.blocked) {
        setTimeout(() => startListeningRef.current?.(), 350);
      }
    },
    [pushToast]
  );

  const speakText = useCallback(
    async (text: string, opts: { relisten?: boolean; force?: boolean } = {}) => {
      const prefs = speechPrefs(opts.force);
      if (!prefs) return;
      setSpeaking(true);
      const result = await playJarvisSpeech(text, prefs);
      setSpeaking(false);
      afterSpeech(result, Boolean(opts.relisten));
    },
    [afterSpeech, speechPrefs]
  );

  // Gentle animated level while Jarvis speaks (real metering of <audio> breaks playback on iOS).
  useEffect(() => {
    if (!speaking) return;
    let t = 0;
    const id = window.setInterval(() => {
      t += 1;
      setAudioLevel(0.35 + 0.3 * Math.abs(Math.sin(t / 2.3)) + Math.random() * 0.15);
    }, 110);
    return () => {
      window.clearInterval(id);
      setAudioLevel(0);
    };
  }, [speaking]);

  // ── Files ──
  const uploadFiles = useCallback(
    async (files: File[]) => {
      for (const file of files.slice(0, 10)) {
        const localId = `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const isImage = file.type.startsWith("image/");
        const kind: PendingAttachment["kind"] = isImage
          ? "image"
          : file.type === "application/pdf"
          ? "pdf"
          : /\.docx$/i.test(file.name)
          ? "document"
          : "text";
        const name = file.name || (isImage ? "screenshot.png" : "file");
        if (file.size > MAX_FILE_BYTES) {
          pushToast({ title: "File too large", description: `${name} is over 20 MB.`, variant: "warning" });
          continue;
        }
        const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
        setPending((prev) => [...prev, { localId, name, kind, previewUrl, status: "uploading" }]);
        try {
          const fd = new FormData();
          fd.append("file", file, name);
          const res = await fetch("/api/jarvis/attachments", { method: "POST", body: fd });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
          setPending((prev) => prev.map((p) => (p.localId === localId ? { ...p, status: "ready", ref: data.attachment } : p)));
          if (data.attachment?.note) pushToast({ title: name, description: data.attachment.note, variant: "warning" });
        } catch (err) {
          setPending((prev) => prev.map((p) => (p.localId === localId ? { ...p, status: "error", error: (err as Error).message } : p)));
          pushToast({ title: `Could not attach ${name}`, description: (err as Error).message, variant: "destructive" });
        }
      }
    },
    [pushToast]
  );

  const removePending = (localId: string) => {
    setPending((prev) => {
      const p = prev.find((x) => x.localId === localId);
      if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
      return prev.filter((x) => x.localId !== localId);
    });
  };

  // ── Sending ──
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const sendCommand = useCallback(
    async (rawText: string) => {
      const clean = rawText.trim();
      const pend = pendingRef.current;
      const ready = pend.filter((p) => p.status === "ready" && p.ref).map((p) => p.ref!) as JarvisAttachmentRef[];
      if (busyRef.current) return;
      if (pend.some((p) => p.status === "uploading")) {
        pushToast({ title: "Please wait", description: "Files are still uploading.", variant: "warning" });
        return;
      }
      if (!clean && ready.length === 0) return;

      busyRef.current = true;
      stopJarvisSpeech();
      setInput("");
      if (inputRef.current) inputRef.current.style.height = "auto";
      pend.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));
      setPending([]);
      setProtocolMenuOpen(false);

      const userMsg: RichJarvisMessage = {
        id: `u-${Date.now()}`,
        sender: "user",
        text: clean || "Please look at the attached file(s).",
        attachments: ready,
        timestamp: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, userMsg]);
      setThinking(true);
      setLiveStatus(null);

      // Jarvis speaks while it writes: sentences are voiced as soon as they are complete.
      const prefs = speechPrefs();
      let speechRunning = false;
      const speech = prefs ? createJarvisSpeechStream(prefs, { onPlaybackStart: () => setSpeaking(true) }) : null;

      const liveId = `j-live-${Date.now()}`;
      let liveText = "";
      let liveShown = false;
      let flushTimer: number | null = null;
      const flushLive = () => {
        flushTimer = null;
        const text = liveText;
        if (!liveShown) {
          liveShown = true;
          setMessages((prev) => [...prev, { id: liveId, sender: "jarvis", text, timestamp: new Date().toISOString(), streaming: true }]);
        } else {
          setMessages((prev) => prev.map((m) => (m.id === liveId ? { ...m, text } : m)));
        }
        setThinking(false);
        requestAnimationFrame(() => {
          const el = scrollRef.current;
          if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
        });
      };

      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
      try {
        const res = await fetch("/api/jarvis/chat/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: clean, attachmentIds: ready.map((r) => r.id) }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || `Jarvis request failed (${res.status})`);
        }

        type DonePayload = {
          reply: string;
          spokenReply?: string;
          messageId?: string;
          actionLink?: { label: string; href: string };
          executedActions?: JarvisExecutedAction[];
          telemetry?: RichJarvisMessage["telemetry"];
          remembered?: string[];
        };
        let data: DonePayload | null = null;
        let streamError: string | null = null;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let pendingLine = "";
        const handleLine = (line: string) => {
          let ev: { type?: string; text?: string; error?: string } & Partial<DonePayload>;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.type === "delta" && typeof ev.text === "string") {
            liveText = liveShown || liveText ? liveText + ev.text : ev.text.trimStart();
            if (!liveText) return;
            if (speech) {
              speech.push(ev.text);
              if (!speechRunning) {
                speechRunning = true;
                setSpeaking(true);
              }
            }
            if (flushTimer === null) flushTimer = window.setTimeout(flushLive, 60);
          } else if (ev.type === "status" && ev.text) {
            setLiveStatus(ev.text);
            setThinking(true);
          } else if (ev.type === "done") {
            data = ev as DonePayload;
          } else if (ev.type === "error") {
            streamError = ev.error || "Jarvis failed to answer.";
          }
        };
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          pendingLine += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = pendingLine.indexOf("\n")) >= 0) {
            const line = pendingLine.slice(0, nl).trim();
            pendingLine = pendingLine.slice(nl + 1);
            if (line) handleLine(line);
          }
        }
        if (pendingLine.trim()) handleLine(pendingLine.trim());
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
        }
        const final = data as DonePayload | null;
        if (!final) {
          throw new Error(
            streamError ||
              "The connection dropped before Jarvis finished. Your message was saved, so refresh the page to see the reply."
          );
        }

        const actions: JarvisExecutedAction[] = final.executedActions ?? [];
        if (actions.length > 0) void refreshWorkspaceLive();
        const finalMsg: RichJarvisMessage = {
          id: final.messageId || `j-${Date.now()}`,
          sender: "jarvis",
          text: final.reply,
          spokenReply: final.spokenReply,
          timestamp: new Date().toISOString(),
          actionLink: final.actionLink,
          executedActions: actions,
          telemetry: final.telemetry,
        };
        setMessages((prev) => (liveShown ? prev.map((m) => (m.id === liveId ? finalMsg : m)) : [...prev, finalMsg]));
        if (Array.isArray(final.remembered) && final.remembered.length > 0) {
          void fetch("/api/jarvis/memory")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => d?.memories && setMemories(d.memories))
            .catch(() => {});
          pushToast({ title: "Jarvis will remember this", description: final.remembered.join(" · ").slice(0, 160), variant: "success" });
        }
        setThinking(false);
        setLiveStatus(null);
        busyRef.current = false;
        if (speech) {
          // Runtimes that can't stream (e.g. Codex) send the whole reply at the end.
          if (!speech.hasText) speech.push(final.spokenReply || final.reply);
          setSpeaking(true);
          const result = await speech.finish();
          setSpeaking(false);
          afterSpeech(result, true);
        }
      } catch (err) {
        if (flushTimer !== null) window.clearTimeout(flushTimer);
        const aborted = (err as Error).name === "AbortError";
        const message = aborted
          ? "Jarvis took too long to answer. Long meetings may still finish in the background; check Meetings, or ask again."
          : navigator.onLine === false
          ? "You're offline. Reconnect and try again."
          : (err as Error).message;
        // Keep what was already written, marked as not finished.
        setMessages((prev) => [
          ...prev.map((m) => (m.id === liveId ? { ...m, streaming: false } : m)),
          { id: `e-${Date.now()}`, sender: "jarvis", text: message, timestamp: new Date().toISOString(), failed: true },
        ]);
        // Put the text back so it can be resent with one tap.
        if (clean && !liveShown) setInput((cur) => cur || clean);
        if (speech) {
          // Let any sentence already started finish, then stop.
          void speech.finish().then(() => setSpeaking(false));
        }
      } finally {
        window.clearTimeout(timer);
        setThinking(false);
        setLiveStatus(null);
        busyRef.current = false;
      }
    },
    [afterSpeech, pushToast, refreshWorkspaceLive, speechPrefs]
  );

  // ── Voice input ──
  const meterCleanupRef = useRef<(() => void) | null>(null);
  const onStream = useCallback((stream: MediaStream | null) => {
    meterCleanupRef.current?.();
    meterCleanupRef.current = null;
    if (!stream) {
      setAudioLevel(0);
      return;
    }
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const id = window.setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        setAudioLevel(Math.min(1, Math.sqrt(sum / buf.length) * 3.5));
      }, 80);
      meterCleanupRef.current = () => {
        window.clearInterval(id);
        try {
          src.disconnect();
        } catch {}
        void ctx.close().catch(() => {});
      };
    } catch {}
  }, []);
  useEffect(() => () => meterCleanupRef.current?.(), []);

  const voice = useJarvisVoiceInput({
    lang: speechLang,
    onFinal: (text) => void sendCommand(text),
    onNotice: (title, description, variant = "warning") => pushToast({ title, description, variant }),
    onStream,
  });

  const startListening = useCallback(() => {
    if (busyRef.current) return;
    stopJarvisSpeech();
    unlockJarvisAudio();
    voice.start();
  }, [voice]);
  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;

  const coreState: JarvisCoreState =
    voice.state === "listening" ? "listening" : thinking || voice.state === "transcribing" ? "thinking" : speaking ? "speaking" : "idle";

  const handleMic = () => {
    unlockJarvisAudio();
    if (voice.state === "listening") voice.stop();
    else if (speaking) {
      stopJarvisSpeech();
      setSpeaking(false);
    } else if (coreState === "idle") startListening();
  };

  // ── Voice mode: a full-screen spoken conversation (tap once, then just talk) ──
  const warmVoiceEngine = useCallback(() => {
    void fetch("/api/jarvis/transcribe", { cache: "no-store" }).catch(() => {});
  }, []);
  useEffect(() => {
    if (voice.engine === "server") warmVoiceEngine();
  }, [voice.engine, warmVoiceEngine]);

  const openVoiceMode = () => {
    unlockJarvisAudio();
    voiceModeRef.current = true;
    setVoiceMode(true);
    setMenuOpen(false);
    setProtocolMenuOpen(false);
    warmVoiceEngine();
    // Start listening inside the same tap: some browsers only open the mic from a tap.
    if (!busyRef.current && voice.state === "idle") {
      stopJarvisSpeech();
      setSpeaking(false);
      voice.start();
    }
  };

  const closeVoiceMode = useCallback(() => {
    voiceModeRef.current = false;
    setVoiceMode(false);
    voice.cancel();
    stopJarvisSpeech();
    setSpeaking(false);
  }, [voice]);

  /** The big button in voice mode: talk, finish talking, or interrupt Jarvis and talk. */
  const voiceModeTap = () => {
    unlockJarvisAudio();
    if (voice.state === "listening") voice.stop();
    else if (speaking) {
      stopJarvisSpeech();
      setSpeaking(false);
      if (!busyRef.current) startListening();
    } else if (coreState === "idle") startListening();
  };

  useEffect(() => {
    if (!voiceMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeVoiceMode();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [voiceMode, closeVoiceMode]);

  // ── Deep links: ?ask=<command> runs a protocol; old ?tab= links go to the new pages ──
  useEffect(() => {
    if (!historyLoaded) return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    if (tab && ["meetings", "directives", "comms"].includes(tab)) {
      router.replace(`/app/jarvis/${tab}`);
      return;
    }
    const ask = params.get("ask");
    if (ask) {
      window.history.replaceState(null, "", "/app/jarvis");
      void sendCommand(ask.slice(0, 2000));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyLoaded]);

  // Close popovers on outside click / Escape.
  useEffect(() => {
    if (!menuOpen && !protocolMenuOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-popover]")) {
        setMenuOpen(false);
        setProtocolMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setProtocolMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, protocolMenuOpen]);

  // ── Settings actions ──
  const savePrefs = async (prefs: VoiceEntitlementState["prefs"]) => {
    const res = await fetch("/api/jarvis/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefs }),
    });
    if (res.ok) setVoiceState((await res.json()) as VoiceEntitlementState);
    else pushToast({ title: "Could not save voice settings", variant: "warning" });
  };

  const saveListenLang = async (lang: string) => {
    setSpeechLang(lang);
    if (voiceState) await savePrefs({ ...voiceState.prefs, listenLang: lang });
  };

  const toggleVoice = async () => {
    if (!voiceState) return;
    unlockJarvisAudio();
    const nextMode = voiceState.prefs.mode === "off" ? (voiceState.entitled ? "platform" : "browser") : "off";
    if (nextMode === "off") stopJarvisSpeech();
    await savePrefs({ ...voiceState.prefs, mode: nextMode as "off" | "browser" | "platform" | "byok", autoSpeak: true });
  };

  const clearConversation = async () => {
    setMenuOpen(false);
    if (!window.confirm("Start a new conversation? The chat on screen is cleared. Jarvis's long-term memory, company data, meetings and tasks stay.")) return;
    const res = await fetch("/api/jarvis/history", { method: "DELETE" });
    if (res.ok) {
      setMessages([]);
      pushToast({ title: "New conversation started", variant: "success" });
    }
  };

  const copyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1500);
    } catch {
      pushToast({ title: "Could not copy", variant: "warning" });
    }
  };

  const reloadMemories = async (res: Response) => {
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      pushToast({ title: "Memory", description: d.error || `Failed (${res.status})`, variant: "warning" });
      return;
    }
    if (d.memories) setMemories(d.memories);
  };
  const addMemory = async () => {
    const content = memoryDraft.trim();
    if (content.length < 3) return;
    await reloadMemories(
      await fetch("/api/jarvis/memory", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) })
    );
    setMemoryDraft("");
  };
  const deleteMemory = async (id: string) => {
    if (id === "all" && !window.confirm("Delete everything Jarvis remembers about you?")) return;
    await reloadMemories(await fetch(`/api/jarvis/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" }));
  };

  const pinned = protocols.filter((p) => p.pinned);
  const listenLabel = LISTEN_LANGUAGES.find((l) => l.lang === speechLang)?.label ?? speechLang;
  const voiceLabel = !voiceOn
    ? "Voice off"
    : voiceState?.prefs.mode === "platform"
    ? "Neural voice"
    : voiceState?.prefs.mode === "browser"
    ? "Device voice"
    : voiceState?.prefs.provider === "elevenlabs"
    ? "ElevenLabs"
    : voiceState?.prefs.provider ?? "Voice";
  const statusText =
    coreState === "listening"
      ? voice.engine === "server"
        ? "Listening… stops when you pause"
        : "Listening…"
      : voice.state === "transcribing"
      ? "Converting voice to text…"
      : thinking
      ? liveStatus ?? "Thinking…"
      : speaking
      ? "Speaking…"
      : "Online";

  const overview = (
    <JarvisOverview
      companyName={company.name}
      agents={agents}
      departmentsCount={departments.length}
      approvals={approvals}
      questions={questions}
      alerts={alerts}
      todayTokens={company.todayTokens}
      todayTokenLimit={company.todayTokenLimit}
      busy={thinking}
      onCommand={(c) => {
        setOverviewOpen(false);
        void sendCommand(c);
      }}
    />
  );

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_330px]">
      {/* ── CHAT ── */}
      <section
        aria-label="Jarvis chat"
        className="jarvis-hud relative flex h-[calc(100dvh-9.5rem)] min-h-[440px] min-w-0 flex-col overflow-clip rounded-2xl border border-cyan-500/25 bg-white dark:bg-[#060c1a] text-slate-800 dark:text-slate-100 shadow-[0_0_60px_rgba(6,182,212,0.10)] sm:h-[calc(100dvh-10.5rem)] lg:h-[calc(100dvh-11.5rem)]"
      >
        {/* Header */}
        <header className="flex items-center justify-between gap-2 border-b border-cyan-500/15 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={handleMic}
              aria-label={coreState === "listening" ? "Stop listening" : "Talk to Jarvis"}
              className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                coreState === "listening"
                  ? "border-emerald-400/60 bg-emerald-500/15"
                  : coreState === "thinking"
                  ? "border-amber-400/50 bg-amber-500/10"
                  : coreState === "speaking"
                  ? "border-sky-400/60 bg-sky-500/15"
                  : "border-cyan-400/40 bg-cyan-500/10"
              }`}
            >
              <Sparkles className={`h-5 w-5 ${coreState === "thinking" ? "animate-pulse text-amber-600 dark:text-amber-300" : "text-cyan-700 dark:text-cyan-300"}`} />
              <span
                className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white dark:border-[#060c1a] ${
                  coreState === "listening" ? "bg-emerald-500 animate-pulse" : coreState === "thinking" ? "bg-amber-500 animate-pulse" : coreState === "speaking" ? "bg-sky-500 animate-pulse" : "bg-emerald-500"
                }`}
              />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-cyan-950 dark:text-cyan-50 sm:text-base">Jarvis</h1>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400" aria-live="polite">
                AI CEO · {company.name} · <span className={coreState !== "idle" ? "font-medium text-cyan-700 dark:text-cyan-300" : ""}>{statusText}</span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <IconToggle
              active={voiceOn}
              onClick={() => void toggleVoice()}
              label={voiceOn ? `Jarvis speaks replies (${voiceLabel}). Tap to mute.` : "Replies are text only. Tap to turn voice on."}
            >
              {voiceOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </IconToggle>
            <button
              type="button"
              onClick={openVoiceMode}
              disabled={!voice.supported}
              aria-label="Voice mode: talk with Jarvis"
              title="Voice mode: talk with Jarvis"
              className="hidden h-9 items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-500/15 px-2.5 text-xs font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 sm:flex"
            >
              <AudioLines className="h-4 w-4" /> Voice mode
            </button>
            <IconToggle active={false} onClick={() => setOverviewOpen(true)} label="Company overview" className="lg:hidden">
              <Activity className="h-4 w-4" />
            </IconToggle>
            <div className="relative" data-popover>
              <IconToggle active={menuOpen} onClick={() => setMenuOpen((v) => !v)} label="Jarvis settings">
                <MoreVertical className="h-4 w-4" />
              </IconToggle>
              {menuOpen && (
                <div role="menu" className="absolute right-0 top-11 z-30 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
                  <label className="block px-2.5 py-2 text-[11px] font-medium text-muted-foreground">
                    I speak in
                    <select
                      value={speechLang}
                      onChange={(e) => void saveListenLang(e.target.value)}
                      className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-cyan-500"
                    >
                      {LISTEN_LANGUAGES.map((l) => (
                        <option key={l.lang} value={l.lang}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <MenuItem icon={Settings} onClick={() => { setMenuOpen(false); setVoiceModalOpen(true); }}>
                    Voice &amp; language <span className="ml-auto text-[10px] text-muted-foreground">{voiceLabel}</span>
                  </MenuItem>
                  <MenuItem
                    icon={Radio}
                    onClick={() => {
                      setMenuOpen(false);
                      unlockJarvisAudio();
                      setHandsFree((v) => !v);
                      pushToast({
                        title: handsFree ? "Hands-free off" : "Hands-free on",
                        description: handsFree ? "" : "In the chat, the mic opens again after Jarvis speaks.",
                        variant: "success",
                      });
                    }}
                  >
                    Hands-free in chat <span className="ml-auto text-[10px] text-muted-foreground">{handsFree ? "On" : "Off"}</span>
                  </MenuItem>
                  <MenuItem icon={Brain} onClick={() => { setMenuOpen(false); setMemoryOpen(true); }}>
                    Memory <span className="ml-auto text-[10px] text-muted-foreground">{memories.length} notes</span>
                  </MenuItem>
                  <MenuItem icon={Zap} href="/app/jarvis/protocols">Manage protocols</MenuItem>
                  <MenuItem icon={MessageSquareMore} href="/app/discord">
                    {company.discordConnected ? `Discord: ${company.discordServer || "linked"}` : "Link Discord"}
                  </MenuItem>
                  <div className="my-1 border-t border-border" />
                  <MenuItem icon={RefreshCw} onClick={() => { setMenuOpen(false); void refreshWorkspaceLive(); }}>Refresh company data</MenuItem>
                  {voice.engine === "server" && (
                    <MenuItem
                      icon={Mic}
                      onClick={() => {
                        setMenuOpen(false);
                        voice.resetEngine();
                        pushToast({ title: "Voice engine reset", description: "Jarvis will try your browser's built-in speech recognition first again.", variant: "success" });
                      }}
                    >
                      Use browser speech recognition
                    </MenuItem>
                  )}
                  <MenuItem icon={Eraser} onClick={() => void clearConversation()}>New conversation</MenuItem>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Transcript */}
        <div
          ref={scrollRef}
          onScroll={onTranscriptScroll}
          className={`relative flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5 ${dragOver ? "ring-2 ring-inset ring-cyan-400/60" : ""}`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const files = Array.from(e.dataTransfer.files ?? []);
            if (files.length) void uploadFiles(files);
          }}
        >
          {dragOver && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-cyan-500/10 text-sm font-medium text-cyan-900 dark:text-cyan-100">
              Drop files to share with Jarvis
            </div>
          )}
          {!historyLoaded && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading your conversation…
            </div>
          )}

          {historyLoaded && messages.length === 0 && !thinking && (
            <div className="mx-auto flex max-w-lg flex-col items-center gap-3 py-6 text-center">
              <JarvisOrb state={coreState} audioLevel={audioLevel} onClick={handleMic} micSupported={voice.supported} compact />
              <p className="text-sm font-semibold text-cyan-950 dark:text-cyan-50">How can I help run {company.name} today?</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Talk or type in English, Urdu or any language. Share screenshots, PDFs or documents with 📎. I can audit agents, assign tasks, hold meetings and issue directives.
              </p>
              {pinned.length > 0 && (
                <div className="mt-1 grid w-full gap-2 sm:grid-cols-2">
                  {pinned.slice(0, 4).map((p) => {
                    const Icon = PROTOCOL_ICON_MAP[p.icon];
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          unlockJarvisAudio();
                          void sendCommand(p.command);
                        }}
                        className="flex items-center gap-2 rounded-xl border border-cyan-500/20 bg-slate-50 dark:bg-[#0b1428] px-3 py-2.5 text-left text-xs font-medium hover:border-cyan-400/60 hover:bg-cyan-500/10"
                      >
                        <Icon className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {messages.map((msg) => (
            <MessageBubble
              key={msg.id}
              msg={msg}
              copied={copiedId === msg.id}
              onCopy={() => void copyMessage(msg.id, msg.text)}
              onSpeak={() => {
                unlockJarvisAudio();
                void speakText(msg.spokenReply || msg.text, { force: true });
              }}
              onRetry={msg.failed ? () => {
                const lastUser = [...messages].reverse().find((m) => m.sender === "user");
                if (lastUser) {
                  setInput("");
                  void sendCommand(lastUser.text);
                }
              } : undefined}
            />
          ))}

          {thinking && (
            <div className="flex justify-start">
              <div className="inline-flex items-center gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                <Loader2 className="h-4 w-4 animate-spin" />
                {liveStatus ?? "Jarvis is thinking…"}
              </div>
            </div>
          )}

          {showJump && (
            <button
              type="button"
              onClick={() => scrollToBottom()}
              className="sticky bottom-2 z-10 mx-auto flex w-fit items-center gap-1.5 rounded-full bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 shadow-lg hover:bg-cyan-400"
            >
              <ArrowDown className="h-3.5 w-3.5" /> New messages
            </button>
          )}
        </div>

        {/* Composer */}
        <div className="space-y-2 border-t border-cyan-500/15 bg-slate-50/80 dark:bg-[#070e1e] px-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-3.5">
          {(voice.state !== "idle" || voice.interim) && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-4 items-end gap-0.5" aria-hidden>
                  {[0.6, 1, 0.75, 0.9].map((w, i) => (
                    <span key={i} className="w-1 rounded-full bg-emerald-500" style={{ height: `${Math.max(4, Math.round(16 * w * (0.3 + audioLevel)))}px` }} />
                  ))}
                </span>
                <span className="truncate" dir="auto">
                  {voice.interim || (voice.state === "listening" ? `Listening (${listenLabel})… speak now` : "Working…")}
                </span>
              </div>
              {voice.state === "listening" && (
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={voice.cancel} className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline">
                    Cancel
                  </button>
                  <button type="button" onClick={voice.stop} className="rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-500">
                    Done
                  </button>
                </div>
              )}
            </div>
          )}

          {pending.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {pending.map((p) => (
                <div
                  key={p.localId}
                  className={`relative flex items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] ${
                    p.status === "error" ? "border-rose-400/40 bg-rose-500/10 text-rose-800 dark:text-rose-200" : "border-cyan-500/30 bg-white dark:bg-[#0c1730] text-cyan-900 dark:text-cyan-100"
                  }`}
                  title={p.error || p.name}
                >
                  {p.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.previewUrl} alt={p.name} className="h-9 w-9 rounded object-cover" />
                  ) : p.kind === "image" ? (
                    <ImageIcon className="h-4 w-4" />
                  ) : (
                    <FileText className="h-4 w-4" />
                  )}
                  <span className="max-w-[140px] truncate">{p.name}</span>
                  {p.status === "uploading" && <Loader2 className="h-3 w-3 animate-spin" />}
                  {p.status === "error" && <XCircle className="h-3 w-3" />}
                  <button type="button" onClick={() => removePending(p.localId)} className="rounded p-0.5 hover:bg-black/5 dark:hover:bg-white/10" aria-label={`Remove ${p.name}`}>
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Protocols: pinned quick buttons + menu with all */}
          {messages.length > 0 && (
            <div className="flex items-center gap-1.5">
              <div className="relative" data-popover>
                <button
                  type="button"
                  onClick={() => setProtocolMenuOpen((v) => !v)}
                  aria-expanded={protocolMenuOpen}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 text-[11px] font-semibold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20"
                >
                  <Zap className="h-3.5 w-3.5" /> Protocols
                </button>
                {protocolMenuOpen && (
                  <div className="absolute bottom-9 left-0 z-30 max-h-[50dvh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
                    {protocols.length === 0 && <p className="px-2.5 py-2 text-xs text-muted-foreground">No protocols yet.</p>}
                    {protocols.map((p) => {
                      const Icon = PROTOCOL_ICON_MAP[p.icon];
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={thinking}
                          onClick={() => {
                            unlockJarvisAudio();
                            void sendCommand(p.command);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent disabled:opacity-50"
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                          <span className="truncate">{p.label}</span>
                        </button>
                      );
                    })}
                    <div className="my-1 border-t border-border" />
                    <Link href="/app/jarvis/protocols" className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:bg-accent">
                      <Plus className="h-3.5 w-3.5" /> Add or edit protocols
                    </Link>
                  </div>
                )}
              </div>
              <div className="flex min-w-0 gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {pinned.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={thinking}
                    onClick={() => {
                      unlockJarvisAudio();
                      void sendCommand(p.command);
                    }}
                    className="h-7 shrink-0 rounded-full border border-cyan-500/20 bg-white dark:bg-[#0c1730] px-2.5 text-[11px] text-cyan-800 dark:text-cyan-200/90 hover:border-cyan-400/60 hover:bg-cyan-500/10 disabled:opacity-50"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              unlockJarvisAudio();
              void sendCommand(input);
            }}
            className="flex items-end gap-1.5 sm:gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.docx,.txt,.md,.csv,.json,.log,.html,.css,.js,.ts,.tsx,.py,.sql,.yaml,.yml,.xml"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (files.length) void uploadFiles(files);
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Share files, PDFs or screenshots"
              title="Share files, PDFs or screenshots"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-500/25 bg-white dark:bg-[#0c162d] text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/10"
            >
              <Paperclip className="h-5 w-5" />
            </button>

            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                const el = e.currentTarget;
                el.style.height = "auto";
                el.style.height = `${Math.min(160, el.scrollHeight)}px`;
              }}
              onKeyDown={(e) => {
                // Desktop: Enter sends, Shift+Enter = new line. Touch keyboards: Enter = new line, tap Send.
                const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !touch) {
                  e.preventDefault();
                  unlockJarvisAudio();
                  void sendCommand(input);
                }
              }}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData?.files ?? []);
                if (files.length) {
                  e.preventDefault();
                  void uploadFiles(files);
                }
              }}
              dir="auto"
              placeholder="Message Jarvis…"
              aria-label="Message Jarvis"
              className="min-h-11 max-h-40 min-w-0 flex-1 resize-none rounded-xl border border-cyan-500/25 bg-white dark:bg-[#0c162d] px-3.5 py-2.5 text-base leading-6 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/40 sm:text-sm"
            />

            {!input.trim() && (
              <button
                type="button"
                onClick={openVoiceMode}
                disabled={!voice.supported}
                aria-label="Voice mode: talk with Jarvis"
                title="Voice mode: talk with Jarvis"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-sky-600 text-white shadow-[0_0_16px_rgba(34,211,238,0.35)] hover:from-cyan-400 hover:to-sky-500 disabled:opacity-50"
              >
                <AudioLines className="h-5 w-5" />
              </button>
            )}
            {input.trim() || pending.some((p) => p.status === "ready") ? (
              <button
                type="submit"
                disabled={thinking}
                aria-label="Send"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-500 text-slate-950 shadow-[0_0_16px_rgba(34,211,238,0.35)] hover:bg-cyan-400 disabled:opacity-50 sm:w-auto sm:gap-1.5 sm:px-4 sm:text-xs sm:font-bold"
              >
                <Send className="h-4 w-4" /> <span className="hidden sm:inline">Send</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleMic}
                disabled={!voice.supported || voice.state === "transcribing" || thinking}
                aria-label={coreState === "listening" ? "Stop listening" : speaking ? "Stop speaking" : "Speak to Jarvis"}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-all disabled:opacity-50 ${
                  coreState === "listening"
                    ? "border-emerald-400 bg-emerald-500 text-white shadow-[0_0_20px_rgba(16,185,129,0.5)]"
                    : speaking
                    ? "border-sky-400 bg-sky-500/20 text-sky-700 dark:text-sky-200"
                    : "border-cyan-400/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/25"
                }`}
              >
                {coreState === "listening" || speaking ? <Square className="h-4 w-4 fill-current" /> : voice.state === "transcribing" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Mic className="h-5 w-5" />}
              </button>
            )}
          </form>
        </div>
      </section>

      {/* ── SIDE PANEL (desktop) ── */}
      <aside className="hidden min-w-0 space-y-4 lg:block">
        <div className="rounded-2xl border border-cyan-500/20 bg-white dark:bg-[#081022] p-3 text-slate-800 dark:text-slate-100">
          <JarvisOrb state={coreState} audioLevel={audioLevel} onClick={handleMic} micSupported={voice.supported} compact />
          <p className="mt-1 text-center text-[11px] text-slate-500 dark:text-slate-400">
            Mic: {listenLabel} · {voiceLabel}
            {voice.engine === "server" ? " · server voice-to-text" : ""}
          </p>
        </div>
        {overview}
      </aside>

      {/* ── Mobile overview ── */}
      <Dialog open={overviewOpen} onClose={() => setOverviewOpen(false)} title="Company overview" description={`What Jarvis sees across ${company.name} right now.`}>
        <div className="max-h-[70dvh] overflow-y-auto">{overview}</div>
      </Dialog>

      {/* ── Memory ── */}
      <Dialog
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        title="Jarvis long-term memory"
        description="What your Jarvis remembers about you and your company. It is kept across logins and new conversations, and only you can see it."
      >
        <div className="space-y-3 text-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void addMemory();
            }}
            className="flex gap-2"
          >
            <input
              value={memoryDraft}
              onChange={(e) => setMemoryDraft(e.target.value)}
              maxLength={500}
              dir="auto"
              placeholder="Add a note, e.g. Always reply in Roman Urdu"
              className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base sm:text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <Button type="submit" size="sm" disabled={memoryDraft.trim().length < 3}>
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </form>
          <div className="max-h-[50vh] space-y-1.5 overflow-y-auto">
            {memories.length === 0 && (
              <p className="rounded-lg border border-dashed border-border p-3 text-muted-foreground">
                Nothing saved yet. Tell Jarvis things like your name, role, goals or how you like replies, and it will remember them.
              </p>
            )}
            {memories.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
                <div className="min-w-0">
                  <p className="break-words" dir="auto">{m.content}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {m.source === "user" ? "Added by you" : "Saved by Jarvis"} · {formatRelativeTime(m.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void deleteMemory(m.id)}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  aria-label="Forget this"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          {memories.length > 0 && (
            <div className="flex justify-end border-t border-border pt-3">
              <Button type="button" size="sm" variant="outline" onClick={() => void deleteMemory("all")}>
                Forget everything
              </Button>
            </div>
          )}
        </div>
      </Dialog>

      {voiceMode && (
        <VoiceModeScreen
          state={coreState}
          speaking={speaking}
          busy={thinking || voice.state === "transcribing"}
          audioLevel={audioLevel}
          interim={voice.interim}
          listening={voice.state === "listening"}
          transcribing={voice.state === "transcribing"}
          status={liveStatus}
          lastUser={[...messages].reverse().find((m) => m.sender === "user")?.text ?? null}
          lastJarvis={lastMessage?.sender === "jarvis" ? lastMessage : null}
          listenLabel={listenLabel}
          voiceLabel={voiceOn ? voiceLabel : voiceState?.entitled ? "Neural voice" : "Device voice"}
          micSupported={voice.supported}
          onTap={voiceModeTap}
          onClose={closeVoiceMode}
        />
      )}

      <JarvisVoiceSettingsModal
        open={voiceModalOpen}
        onClose={() => setVoiceModalOpen(false)}
        entitlement={voiceState}
        onUpdated={(next) => {
          setVoiceState(next);
          if (next.prefs.listenLang) setSpeechLang(next.prefs.listenLang);
        }}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────

function VoiceModeScreen({
  state,
  speaking,
  busy,
  audioLevel,
  interim,
  listening,
  transcribing,
  status,
  lastUser,
  lastJarvis,
  listenLabel,
  voiceLabel,
  micSupported,
  onTap,
  onClose,
}: {
  state: JarvisCoreState;
  speaking: boolean;
  busy: boolean;
  audioLevel: number;
  interim: string;
  listening: boolean;
  transcribing: boolean;
  status: string | null;
  lastUser: string | null;
  lastJarvis: RichJarvisMessage | null;
  listenLabel: string;
  voiceLabel: string;
  micSupported: boolean;
  onTap: () => void;
  onClose: () => void;
}) {
  const captionRef = useRef<HTMLDivElement | null>(null);
  const jarvisText = lastJarvis?.text ?? "";
  useEffect(() => {
    const el = captionRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [jarvisText, interim]);

  const tapDisabled = !micSupported || (!speaking && busy);
  const hint = listening
    ? "Speak now. Jarvis answers when you pause."
    : transcribing
    ? "Converting your voice to text…"
    : busy
    ? status ?? "Jarvis is thinking…"
    : speaking
    ? "Tap to interrupt and talk"
    : "Tap to talk";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice conversation with Jarvis"
      className="fixed inset-0 z-[55] flex flex-col bg-gradient-to-b from-white via-cyan-50 to-white pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] text-slate-800 dark:from-[#040914] dark:via-[#071530] dark:to-[#040914] dark:text-slate-100"
    >
      <div className="flex items-center justify-between gap-3 px-4">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-bold text-cyan-950 dark:text-cyan-50">
            <AudioLines className="h-4 w-4 text-cyan-600 dark:text-cyan-400" /> Jarvis voice mode
          </p>
          <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
            You speak {listenLabel} · {voiceLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close voice mode"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-300/70 bg-white/70 text-slate-600 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-5">
        <JarvisOrb state={state} audioLevel={audioLevel} onClick={onTap} micSupported={micSupported} compact />
        <div ref={captionRef} className="max-h-[28dvh] w-full max-w-xl overflow-y-auto overscroll-contain text-center" aria-live="polite">
          {listening || transcribing ? (
            <p className="text-lg font-medium leading-relaxed text-emerald-800 dark:text-emerald-200" dir="auto">
              {interim || (listening ? "Listening…" : "Converting your voice to text…")}
            </p>
          ) : (
            <div className="space-y-2">
              {lastUser && (busy || lastJarvis?.streaming) && (
                <p className="text-sm text-slate-500 dark:text-slate-400" dir="auto">
                  “{lastUser.length > 160 ? `${lastUser.slice(0, 160)}…` : lastUser}”
                </p>
              )}
              {jarvisText ? (
                <p
                  className={`whitespace-pre-wrap text-base leading-relaxed sm:text-lg ${lastJarvis?.failed ? "text-rose-700 dark:text-rose-300" : "text-slate-800 dark:text-slate-100"}`}
                  dir="auto"
                >
                  {jarvisText}
                  {lastJarvis?.streaming && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-cyan-500/70" aria-hidden />}
                </p>
              ) : !busy ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">Tap the button and speak. Jarvis answers out loud and keeps listening.</p>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-center gap-8 px-6 pt-3">
        <button
          type="button"
          onClick={onClose}
          aria-label="End voice mode"
          className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-lg hover:bg-rose-400"
        >
          <X className="h-6 w-6" />
        </button>
        <button
          type="button"
          onClick={onTap}
          disabled={tapDisabled}
          aria-label={listening ? "Done talking" : speaking ? "Interrupt Jarvis and talk" : "Talk"}
          className={`flex h-20 w-20 items-center justify-center rounded-full text-white shadow-xl transition-all disabled:opacity-60 ${
            listening
              ? "bg-emerald-500 shadow-[0_0_30px_rgba(16,185,129,0.55)]"
              : speaking
              ? "bg-sky-500 shadow-[0_0_30px_rgba(56,189,248,0.55)]"
              : busy
              ? "bg-amber-500"
              : "bg-gradient-to-br from-cyan-500 to-sky-600 shadow-[0_0_30px_rgba(34,211,238,0.45)]"
          }`}
        >
          {listening || speaking ? (
            <Square className="h-7 w-7 fill-current" />
          ) : busy ? (
            <Loader2 className="h-8 w-8 animate-spin" />
          ) : (
            <Mic className="h-8 w-8" />
          )}
        </button>
        <span className="h-14 w-14" aria-hidden />
      </div>
      <p className="mt-3 px-6 text-center text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
        {hint}
      </p>
    </div>
  );
}

function IconToggle({
  active,
  onClick,
  label,
  children,
  className = "",
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
        active
          ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200"
          : "border-transparent text-slate-500 dark:text-slate-400 hover:border-cyan-500/30 hover:bg-cyan-500/10 hover:text-cyan-800 dark:hover:text-cyan-200"
      } ${className}`}
    >
      {children}
    </button>
  );
}

function MenuItem({
  icon: Icon,
  onClick,
  href,
  children,
}: {
  icon: typeof Settings;
  onClick?: () => void;
  href?: string;
  children: React.ReactNode;
}) {
  const cls = "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-accent";
  if (href) {
    return (
      <Link href={href} role="menuitem" className={cls}>
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        {children}
      </Link>
    );
  }
  return (
    <button type="button" role="menuitem" onClick={onClick} className={cls}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      {children}
    </button>
  );
}

function MessageBubble({
  msg,
  copied,
  onCopy,
  onSpeak,
  onRetry,
}: {
  msg: RichJarvisMessage;
  copied: boolean;
  onCopy: () => void;
  onSpeak: () => void;
  onRetry?: () => void;
}) {
  const mine = msg.sender === "user";
  const href = msg.actionLink ? normalizeHref(msg.actionLink.href) : null;
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`group max-w-[92%] space-y-2 rounded-2xl px-3.5 py-2.5 sm:max-w-[80%] ${
          mine
            ? "rounded-br-md bg-cyan-600 text-white dark:bg-cyan-700"
            : msg.failed
            ? "rounded-bl-md border border-rose-400/40 bg-rose-500/10 text-rose-900 dark:text-rose-100"
            : "rounded-bl-md border border-cyan-500/15 bg-slate-50 dark:bg-[#0c1730] text-slate-800 dark:text-slate-100"
        }`}
      >
        {msg.executedActions && msg.executedActions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {msg.executedActions.map((act, i) => (
              <span
                key={`${msg.id}-act-${i}`}
                title={act.detail}
                className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] ${
                  act.status === "success"
                    ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                    : act.status === "blocked"
                    ? "border-rose-400/40 bg-rose-500/10 text-rose-800 dark:text-rose-200"
                    : "border-cyan-400/30 bg-cyan-500/10 text-cyan-800 dark:text-cyan-200"
                }`}
              >
                {act.status === "success" ? <CheckCircle2 className="h-3 w-3 shrink-0" /> : act.status === "blocked" ? <XCircle className="h-3 w-3 shrink-0" /> : <Terminal className="h-3 w-3 shrink-0" />}
                <span className="truncate font-semibold">{act.label}</span>
              </span>
            ))}
          </div>
        )}

        {msg.attachments && msg.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {msg.attachments.map((att) =>
              att.kind === "image" ? (
                <a key={att.id} href={`/api/jarvis/attachments/${att.id}`} target="_blank" rel="noreferrer" title={att.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/jarvis/attachments/${att.id}`} alt={att.name} className="h-24 max-w-[180px] rounded-lg border border-white/30 object-cover" />
                </a>
              ) : (
                <a
                  key={att.id}
                  href={`/api/jarvis/attachments/${att.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${mine ? "border-white/30 bg-white/10" : "border-cyan-500/30 bg-cyan-500/10"}`}
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{att.name}</span>
                </a>
              )
            )}
          </div>
        )}

        <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed" dir="auto">
          {msg.text}
          {msg.streaming && <span className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-cyan-500/70" aria-hidden />}
        </p>

        {href && msg.actionLink && (
          <Link href={href} className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:underline">
            {msg.actionLink.label} <ArrowRight className="h-3 w-3" />
          </Link>
        )}

        {!msg.streaming && (
        <div className={`flex items-center gap-1 text-[10px] ${mine ? "justify-end text-white/75" : "text-slate-500 dark:text-slate-400"}`}>
          <span>{formatRelativeTime(msg.timestamp)}</span>
          {msg.telemetry && <span className="hidden sm:inline">· {msg.telemetry.model}</span>}
          <button type="button" onClick={onCopy} aria-label="Copy message" className="ml-1 rounded p-1 hover:bg-black/10 dark:hover:bg-white/10">
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          </button>
          {!mine && !msg.failed && (
            <button type="button" onClick={onSpeak} className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-medium text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/15">
              <Volume2 className="h-3 w-3" /> Speak
            </button>
          )}
          {onRetry && (
            <button type="button" onClick={onRetry} className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-medium hover:bg-rose-500/15">
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          )}
        </div>
        )}
      </div>
    </div>
  );
}

type StoreState = ReturnType<typeof useWorkspaceStore.getState>;

function JarvisOverview({
  companyName,
  agents,
  departmentsCount,
  approvals,
  questions,
  alerts,
  todayTokens,
  todayTokenLimit,
  busy,
  onCommand,
}: {
  companyName: string;
  agents: StoreState["agents"];
  departmentsCount: number;
  approvals: StoreState["approvals"];
  questions: StoreState["questions"];
  alerts: StoreState["alerts"];
  todayTokens: number;
  todayTokenLimit: number;
  busy: boolean;
  onCommand: (command: string) => void;
}) {
  const working = agents.filter((a) => a.status === "working").length;
  const stuck = agents.filter((a) => a.status === "stuck");
  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const red = pendingApprovals.filter((a) => a.risk === "red").length;
  const openQuestions = questions.filter((q) => q.status === "open");
  const activeAlerts = alerts.filter((a) => !a.resolved);
  const todayCost = agents.length > 0 && agents.every((a) => a.costTodayUsd !== null) ? agents.reduce((s, a) => s + (a.costTodayUsd ?? 0), 0) : null;
  const tokenPct = Math.min(100, Math.round((todayTokens / Math.max(1, todayTokenLimit)) * 100));
  const card = "rounded-2xl border border-cyan-500/20 bg-white dark:bg-[#081022] p-3.5 text-slate-800 dark:text-slate-100";

  return (
    <div className="space-y-4" aria-label={`${companyName} overview`}>
      <div className="grid grid-cols-2 gap-2.5">
        <Kpi href="/app/agents" label="Agents working" icon={Bot} value={`${working}/${agents.length}`} sub={`${stuck.length} stuck · ${departmentsCount} depts`} />
        <Kpi href="/app/approvals" label="Approvals" icon={ShieldCheck} value={String(pendingApprovals.length)} sub={red ? `${red} high risk` : "none high risk"} tone={red ? "rose" : undefined} />
        <Kpi href="/app/usage" label="AI spend today" icon={BarChart3} value={formatCurrency(todayCost)} sub={`${tokenPct}% of token limit`} />
        <Kpi href="/app/questions" label="Questions" icon={HelpCircle} value={String(openQuestions.length)} sub={`${formatTokens(todayTokens)} tokens`} />
      </div>

      <div className={card}>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold">Needs attention</p>
          <Link href="/app/alerts" className="text-[11px] text-cyan-700 dark:text-cyan-300 hover:underline">All alerts</Link>
        </div>
        <div className="space-y-1.5 text-xs">
          {stuck.map((ag) => (
            <div key={ag.id} className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5">
              <div className="min-w-0">
                <p className="truncate font-semibold text-rose-800 dark:text-rose-200">{ag.name}</p>
                <p className="truncate text-[10px] text-rose-700 dark:text-rose-300/80">{ag.role} · stuck</p>
              </div>
              <button type="button" disabled={busy} onClick={() => onCommand(`Why is ${ag.name} stuck? Fix it or pause ${ag.name}.`)} className="shrink-0 rounded-md bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-500 disabled:opacity-50">
                Ask Jarvis
              </button>
            </div>
          ))}
          {pendingApprovals.slice(0, 3).map((ap) => (
            <Link key={ap.id} href="/app/approvals" className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5 hover:border-cyan-500/40">
              <span className="truncate">{ap.title}</span>
              <Badge variant={ap.risk}>{ap.risk}</Badge>
            </Link>
          ))}
          {activeAlerts.slice(0, 2).map((al) => (
            <div key={al.id} className="rounded-lg border border-border px-2.5 py-1.5">
              <p className="line-clamp-1 font-medium">{al.title}</p>
              <p className="line-clamp-1 text-[10px] text-slate-500 dark:text-slate-400">{al.description}</p>
            </div>
          ))}
          {stuck.length === 0 && pendingApprovals.length === 0 && activeAlerts.length === 0 && (
            <p className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" /> All clear.
            </p>
          )}
        </div>
      </div>

      <div className={card}>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs font-semibold">Team</p>
          <Link href="/app/agents" className="text-[11px] text-cyan-700 dark:text-cyan-300 hover:underline">All agents</Link>
        </div>
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {agents.length === 0 && <p className="text-xs text-slate-500">No agents yet. Ask Jarvis to hire your first team.</p>}
          {agents.map((ag) => (
            <div key={ag.id} className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-xs hover:bg-slate-50 dark:hover:bg-[#0b1428]">
              <Link href={`/app/agents/${ag.id}`} className="flex min-w-0 items-center gap-2">
                <span className={`h-2 w-2 shrink-0 rounded-full ${ag.status === "working" ? "bg-emerald-500" : ag.status === "stuck" ? "bg-rose-500 animate-pulse" : ag.status === "idle" ? "bg-amber-500" : "bg-slate-400"}`} />
                <span className="truncate">{ag.name}</span>
                <span className="hidden truncate text-[10px] text-slate-500 xl:inline">{ag.role}</span>
              </Link>
              <button
                type="button"
                disabled={busy}
                onClick={() => onCommand(ag.status === "stopped" ? `Resume ${ag.name}` : `Pause ${ag.name}`)}
                aria-label={ag.status === "stopped" ? `Resume ${ag.name}` : `Pause ${ag.name}`}
                className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-cyan-500/10 hover:text-cyan-700 dark:hover:text-cyan-300 disabled:opacity-50"
              >
                {ag.status === "stopped" ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
        <Link href="/app/jarvis/meetings" className="rounded-xl border border-cyan-500/20 bg-white dark:bg-[#081022] px-2 py-2 hover:border-cyan-400/60">
          Meetings
        </Link>
        <Link href="/app/jarvis/directives" className="rounded-xl border border-cyan-500/20 bg-white dark:bg-[#081022] px-2 py-2 hover:border-cyan-400/60">
          Directives
        </Link>
        <Link href="/app/jarvis/comms" className="rounded-xl border border-cyan-500/20 bg-white dark:bg-[#081022] px-2 py-2 hover:border-cyan-400/60">
          Comms
        </Link>
      </div>
    </div>
  );
}

function Kpi({
  href,
  label,
  icon: Icon,
  value,
  sub,
  tone,
}: {
  href: string;
  label: string;
  icon: typeof Bot;
  value: string;
  sub: string;
  tone?: "rose";
}) {
  return (
    <Link
      href={href}
      className={`rounded-2xl border bg-white dark:bg-[#081022] p-3 text-slate-800 dark:text-slate-100 transition-colors hover:border-cyan-400/60 ${tone === "rose" ? "border-rose-500/30" : "border-cyan-500/20"}`}
    >
      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
        <span className="truncate">{label}</span>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${tone === "rose" ? "text-rose-600 dark:text-rose-400" : "text-cyan-600 dark:text-cyan-400"}`} />
      </div>
      <p className="mt-1 text-lg font-bold">{value}</p>
      <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">{sub}</p>
    </Link>
  );
}
