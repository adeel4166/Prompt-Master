"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Voice input for Jarvis, built to work on every browser:
 *
 * 1. "browser" engine: the Web Speech API (Chrome/Edge desktop & Android, Safari). Free and live.
 * 2. "server" engine: records with MediaRecorder and sends the clip to /api/jarvis/transcribe
 *    (local Whisper on the server). Used when the browser has no speech API, or when it refuses
 *    to run it: Chrome/Edge/Firefox on iPhone report "service-not-allowed", Safari does the same
 *    when Siri & Dictation are off, Brave/Chromium forks report "network", some languages report
 *    "language-not-supported". The switch happens automatically and is remembered on the device.
 *
 * The recorder stops by itself after ~1.5 s of silence, like the browser engine does.
 */

export type VoiceInputState = "idle" | "listening" | "transcribing";

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: { length: number; [index: number]: { isFinal: boolean; 0: { transcript: string } } };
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
type SpeechCtor = new () => BrowserSpeechRecognition;

const ENGINE_KEY = "jarvis-voice-engine";
/** Errors after which the browser engine will keep failing on this device. */
const FALLBACK_ERRORS = new Set(["service-not-allowed", "network", "language-not-supported", "bad-grammar"]);

function getSpeechCtor(): SpeechCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/** iPhone/iPad browsers other than Safari can't use Apple's speech service. */
function isIOSNonSafari(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return iOS && /CriOS|FxiOS|EdgiOS|OPiOS|GSA|DuckDuckGo|YaBrowser|Brave/i.test(ua);
}

function canRecord(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

function pickMime(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/aac"]) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

export interface VoiceInputOptions {
  lang: string;
  onFinal: (text: string) => void;
  onNotice: (title: string, description: string, variant?: "warning" | "destructive" | "success") => void;
  /** Receives the live mic stream for the level meter (and null when it ends). */
  onStream?: (stream: MediaStream | null) => void;
}

export function useJarvisVoiceInput({ lang, onFinal, onNotice, onStream }: VoiceInputOptions) {
  const [state, setState] = useState<VoiceInputState>("idle");
  const [interim, setInterim] = useState("");
  const [supported, setSupported] = useState(true);
  const [engine, setEngine] = useState<"browser" | "server">("browser");

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const vadCleanupRef = useRef<(() => void) | null>(null);
  const discardRef = useRef(false);
  const opts = useRef({ lang, onFinal, onNotice, onStream });
  opts.current = { lang, onFinal, onNotice, onStream };

  useEffect(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem(ENGINE_KEY) : null;
    const hasApi = Boolean(getSpeechCtor());
    const useServer = saved === "server" || !hasApi || isIOSNonSafari();
    setEngine(useServer && canRecord() ? "server" : hasApi ? "browser" : "server");
    setSupported(hasApi || canRecord());
  }, []);

  const releaseStream = useCallback(() => {
    vadCleanupRef.current?.();
    vadCleanupRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    opts.current.onStream?.(null);
  }, []);

  const transcribe = useCallback(async (blob: Blob) => {
    setState("transcribing");
    setInterim("Converting your voice to text…");
    try {
      const ext = blob.type.includes("mp4") || blob.type.includes("aac") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      const fd = new FormData();
      fd.append("audio", blob, `command.${ext}`);
      fd.append("lang", opts.current.lang);
      const res = await fetch("/api/jarvis/transcribe", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { transcript?: string; error?: string };
      if (!res.ok) throw new Error(data.error || `Voice service error (${res.status})`);
      const text = (data.transcript ?? "").trim();
      if (text) opts.current.onFinal(text);
      else opts.current.onNotice("Didn't catch that", "No speech was heard. Try again a little closer to the mic.");
    } catch (err) {
      opts.current.onNotice("Voice to text failed", (err as Error).message, "warning");
    } finally {
      setInterim("");
      setState("idle");
    }
  }, []);

  const startRecorder = useCallback(async () => {
    if (!canRecord()) {
      opts.current.onNotice(
        "Microphone not available",
        window.isSecureContext ? "This browser cannot record audio. Please type your message." : "The microphone needs a secure (https) connection.",
        "warning"
      );
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      opts.current.onNotice(
        name === "NotFoundError" ? "No microphone found" : "Microphone permission needed",
        name === "NotFoundError"
          ? "Connect a microphone, or type your message."
          : "Allow microphone access for this site in your browser settings (on iPhone: Settings → your browser → Microphone), then tap the mic again.",
        "warning"
      );
      setState("idle");
      return;
    }
    streamRef.current = stream;
    opts.current.onStream?.(stream);
    const mime = pickMime();
    let recorder: MediaRecorder;
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      recorder = new MediaRecorder(stream);
    }
    const chunks: Blob[] = [];
    discardRef.current = false;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      recorderRef.current = null;
      releaseStream();
      const blob = new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" });
      if (discardRef.current || blob.size < 1200) {
        setInterim("");
        setState("idle");
        return;
      }
      void transcribe(blob);
    };
    recorderRef.current = recorder;
    recorder.start(250);
    setState("listening");
    setInterim("");

    // Voice activity detection: stop after silence once speech was heard; give up if nothing is said.
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.fftSize);
        const started = performance.now();
        let heard = false;
        let lastLoud = started;
        let noise = 0.01;
        const timer = window.setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) {
            const v = (buf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / buf.length);
          const now = performance.now();
          if (!heard) noise = noise * 0.9 + rms * 0.1;
          if (rms > Math.max(0.025, noise * 2.5)) {
            heard = true;
            lastLoud = now;
          }
          const r = recorderRef.current;
          if (!r || r.state === "inactive") return;
          if (heard && now - lastLoud > 1500) r.stop();
          else if (!heard && now - started > 9000) {
            discardRef.current = true;
            r.stop();
            opts.current.onNotice("Didn't hear anything", "Tap the mic and start speaking.");
          } else if (now - started > 90_000) r.stop();
        }, 120);
        vadCleanupRef.current = () => {
          window.clearInterval(timer);
          try {
            src.disconnect();
          } catch {}
          void ctx.close().catch(() => {});
        };
      }
    } catch {
      // Without VAD the user stops recording by tapping the mic again.
    }
  }, [releaseStream, transcribe]);

  const switchToServer = useCallback((persist: boolean) => {
    setEngine("server");
    if (persist) {
      try {
        localStorage.setItem(ENGINE_KEY, "server");
      } catch {}
    }
  }, []);

  const startBrowser = useCallback(() => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      switchToServer(false);
      void startRecorder();
      return;
    }
    try {
      recognitionRef.current?.abort();
    } catch {}
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = opts.current.lang;
    let finalText = "";
    let failed = false;

    rec.onresult = (event) => {
      let live = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += chunk;
        else live += chunk;
      }
      setInterim(`${finalText} ${live}`.trim());
    };
    const endMeter = () => {
      opts.current.onStream?.(null);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    rec.onerror = (event) => {
      failed = true;
      recognitionRef.current = null;
      endMeter();
      const err = event.error;
      if (err === "no-speech" || err === "aborted") {
        setInterim("");
        setState("idle");
        if (err === "no-speech") opts.current.onNotice("Didn't hear anything", "Tap the mic and start speaking.");
        return;
      }
      // Anything else (service-not-allowed, network, not-allowed, audio-capture, language-not-supported):
      // record on the device and convert on the server instead. getUserMedia shows the permission
      // prompt if the mic itself is blocked.
      if (canRecord()) {
        switchToServer(FALLBACK_ERRORS.has(err));
        if (FALLBACK_ERRORS.has(err)) {
          opts.current.onNotice("Switched voice engine", "This browser blocks its built-in speech service, so Jarvis now converts your voice on the server. Speak now.", "success");
        }
        void startRecorder();
      } else {
        setState("idle");
        opts.current.onNotice("Voice input unavailable", `The browser reported "${err}". Please type your message.`, "warning");
      }
    };
    rec.onend = () => {
      if (recognitionRef.current === rec) recognitionRef.current = null;
      if (failed) return;
      const text = finalText.trim();
      setInterim("");
      setState("idle");
      endMeter();
      if (text) opts.current.onFinal(text);
    };

    recognitionRef.current = rec;
    setState("listening");
    setInterim("");
    try {
      rec.start();
    } catch {
      recognitionRef.current = null;
      switchToServer(false);
      void startRecorder();
      return;
    }
    // The speech API exposes no audio, so open a parallel stream only for the level meter.
    if (typeof navigator.mediaDevices?.getUserMedia === "function") {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((s) => {
          if (recognitionRef.current !== rec) {
            s.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = s;
          opts.current.onStream?.(s);
        })
        .catch(() => {});
    }
  }, [startRecorder, switchToServer]);

  const start = useCallback(() => {
    if (state !== "idle") return;
    if (engine === "server") void startRecorder();
    else startBrowser();
  }, [engine, startBrowser, startRecorder, state]);

  /** Stops listening and processes what was said so far. */
  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {}
    const r = recorderRef.current;
    if (r && r.state !== "inactive") {
      try {
        r.stop();
      } catch {}
    } else if (!recognitionRef.current) {
      releaseStream();
    }
  }, [releaseStream]);

  /** Stops listening and throws away the recording. */
  const cancel = useCallback(() => {
    discardRef.current = true;
    try {
      recognitionRef.current?.abort();
    } catch {}
    recognitionRef.current = null;
    const r = recorderRef.current;
    if (r && r.state !== "inactive") {
      try {
        r.stop();
      } catch {}
    }
    releaseStream();
    setInterim("");
    setState("idle");
  }, [releaseStream]);

  const resetEngine = useCallback(() => {
    try {
      localStorage.removeItem(ENGINE_KEY);
    } catch {}
    setEngine(getSpeechCtor() && !isIOSNonSafari() ? "browser" : "server");
  }, []);

  // Release the mic when the tab is hidden or the page unmounts.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") cancel();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      cancel();
    };
  }, [cancel]);

  return { state, interim, supported, engine, start, stop, cancel, resetEngine };
}
